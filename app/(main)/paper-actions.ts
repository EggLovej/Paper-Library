"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";

import { findAnalysisModel } from "@/lib/analysis/models";
import { logAdminAuditEvent } from "@/lib/auth/audit";
import {
  isRowId,
  startOwnerAction,
  type ActionFailure,
  type ActionResult,
} from "@/lib/auth/owner-action";
import { getErrorMessage } from "@/lib/errors";
import { runPaperWorker } from "@/lib/jobs/paper-processing-jobs";
import { queuePaperForProcessing } from "@/lib/papers/queue-paper-processing";
import { submitPaperUrl } from "@/lib/papers/submit-paper";
import type { SupabaseServerClient } from "@/lib/supabase/server";

import { decidePaper, type DecisionResult } from "./triage/actions";

// What the owner can do with a paper outside the Triage screen. Each action
// checks the session and its arguments itself, and ends by having the screen
// it was called from drawn again with what is true now.

// Reading a paper takes minutes. The pages that offer these actions allow
// the server that long (their maxDuration), and the reading starts once the
// action has answered.
const WORKER_SECONDS = 300;

const MAX_URL_LENGTH = 2_000;
const MAX_IDEA_LENGTH = 2_000;

function startReading(supabase: SupabaseServerClient, startedAtMs: number) {
  after(() =>
    runPaperWorker(supabase, {
      source: "app",
      startedAtMs,
      maxDurationSeconds: WORKER_SECONDS,
    }),
  );
}

// Save, skip, put off or take a decision back, from a paper's own page.
export async function setPaperVerdict(
  paperId: string,
  action: "save" | "skip" | "later" | "clear",
): Promise<DecisionResult> {
  const result = await decidePaper(paperId, action);

  if (result.ok) {
    refresh();
  }

  return result;
}

export async function markPaperRead(
  paperId: string,
  read: boolean,
): Promise<ActionResult> {
  const started = await startOwnerAction();

  if (!started.ok) {
    return started;
  }

  if (!isRowId(paperId) || typeof read !== "boolean") {
    return { ok: false, reason: "failed" };
  }

  const { supabase, request } = started;
  const { data, error } = await supabase
    .from("papers")
    .update({ read_at: read ? new Date().toISOString() : null })
    .eq("id", paperId)
    .select("id")
    .maybeSingle();

  if (error) {
    console.error("A paper could not be marked as read", {
      paperId,
      error: error.message,
    });

    return { ok: false, reason: "failed" };
  }

  if (!data) {
    return { ok: false, reason: "not_found" };
  }

  await logAdminAuditEvent(supabase, request, {
    action: "paper_read_updated",
    resourceType: "paper",
    resourceId: paperId,
    metadata: { read, source: "app" },
  });
  refresh();

  return { ok: true };
}

// Deletes the paper and tells Scholar Inbox that the owner is not
// interested, in one step. On success it leads to the library, so it only
// ever answers with a failure.
export async function tossPaper(paperId: string): Promise<ActionFailure> {
  const started = await startOwnerAction();

  if (!started.ok) {
    return started;
  }

  if (!isRowId(paperId)) {
    return { ok: false, reason: "failed" };
  }

  const { supabase, request } = started;
  const { data: tossed, error } = await supabase.rpc("toss_paper", {
    p_paper_id: paperId,
  });

  if (error) {
    console.error("A paper could not be tossed", {
      paperId,
      error: error.message,
    });

    return { ok: false, reason: "failed" };
  }

  if (!tossed) {
    return { ok: false, reason: "not_found" };
  }

  await logAdminAuditEvent(supabase, request, {
    action: "paper_deleted",
    resourceType: "paper",
    resourceId: paperId,
  });

  // The paper's page is gone with it.
  redirect("/library");
}

async function readAgain(
  paperId: string,
  mode: "retry" | "reprocess",
  model: string | null,
): Promise<ActionResult> {
  const startedAtMs = Date.now();
  const started = await startOwnerAction();

  if (!started.ok) {
    return started;
  }

  if (!isRowId(paperId)) {
    return { ok: false, reason: "failed" };
  }

  const { supabase, request } = started;
  const result = await queuePaperForProcessing({
    mode,
    model,
    paperId,
    request,
    supabase,
  });

  if (result.status === "not_found") {
    return { ok: false, reason: "not_found" };
  }

  if (result.status === "refused") {
    return { ok: false, reason: "failed", message: result.message };
  }

  if (result.status === "failed") {
    console.error("A paper could not be queued", {
      paperId,
      mode,
      error: result.message,
    });

    return { ok: false, reason: "failed" };
  }

  startReading(supabase, startedAtMs);
  refresh();

  return { ok: true };
}

// Takes a paper whose reading failed through the whole process again.
export async function retryPaper(paperId: string): Promise<ActionResult> {
  return readAgain(paperId, "retry", null);
}

// Has one of the models on offer analyse a paper again.
export async function analyzePaper(
  paperId: string,
  modelId: string,
): Promise<ActionResult> {
  const model =
    typeof modelId === "string" ? findAnalysisModel(modelId) : null;

  if (!model) {
    return {
      ok: false,
      reason: "failed",
      message: "That model is not on offer.",
    };
  }

  if (!model.available) {
    return {
      ok: false,
      reason: "failed",
      message: `${model.label} cannot be used: its API key is not set.`,
    };
  }

  return readAgain(paperId, "reprocess", model.id);
}

// Adds a paper by its arXiv or Scholar Inbox address.
export async function addPaper(
  url: string,
): Promise<ActionResult<{ arxivId: string; added: boolean }>> {
  const startedAtMs = Date.now();
  const started = await startOwnerAction();

  if (!started.ok) {
    return started;
  }

  const address = typeof url === "string" ? url.trim() : "";

  if (address.length === 0 || address.length > MAX_URL_LENGTH) {
    return {
      ok: false,
      reason: "failed",
      message: "Paste the address of an arXiv or Scholar Inbox paper.",
    };
  }

  const { supabase, request } = started;

  try {
    const result = await submitPaperUrl(supabase, address, {
      auditSource: "app",
    });

    if (result.status === "invalid_url") {
      return { ok: false, reason: "failed", message: result.error };
    }

    await logAdminAuditEvent(supabase, request, {
      action: "paper_submitted",
      resourceType: "paper",
      resourceId: result.paperId,
      metadata: {
        source: "app",
        arxivId: result.arxivId,
        status: result.status,
      },
    });
    startReading(supabase, startedAtMs);
    refresh();

    return {
      ok: true,
      arxivId: result.arxivId,
      added: result.status === "accepted",
    };
  } catch (error) {
    console.error("A paper could not be added", {
      error: getErrorMessage(error, "Unknown error."),
    });

    return { ok: false, reason: "failed" };
  }
}

// Keeps one of a paper's project ideas for later.
export async function saveProject(
  paperId: string,
  text: string,
): Promise<ActionResult> {
  const started = await startOwnerAction();

  if (!started.ok) {
    return started;
  }

  const idea = typeof text === "string" ? text.trim() : "";

  if (!isRowId(paperId) || idea.length === 0 || idea.length > MAX_IDEA_LENGTH) {
    return { ok: false, reason: "failed" };
  }

  const { supabase, request } = started;
  const { data, error } = await supabase
    .from("saved_project_ideas")
    .insert({ paper_id: paperId, idea_text: idea, status: "saved" })
    .select("id")
    .single();

  // Saving the same idea twice leaves it saved.
  if (error && error.code !== "23505") {
    // The paper was tossed in the meantime.
    if (error.code === "23503") {
      return { ok: false, reason: "not_found" };
    }

    console.error("A project could not be saved", {
      paperId,
      error: error.message,
    });

    return { ok: false, reason: "failed" };
  }

  if (data) {
    await logAdminAuditEvent(supabase, request, {
      action: "project_idea_saved",
      resourceType: "saved_project_idea",
      resourceId: data.id,
      metadata: { paperId, ideaText: idea },
    });
  }

  refresh();

  return { ok: true };
}

export async function removeProject(projectId: string): Promise<ActionResult> {
  const started = await startOwnerAction();

  if (!started.ok) {
    return started;
  }

  if (!isRowId(projectId)) {
    return { ok: false, reason: "failed" };
  }

  const { supabase, request } = started;
  const { data, error } = await supabase
    .from("saved_project_ideas")
    .delete()
    .eq("id", projectId)
    .select("id, paper_id, idea_text")
    .maybeSingle();

  if (error) {
    console.error("A saved project could not be removed", {
      projectId,
      error: error.message,
    });

    return { ok: false, reason: "failed" };
  }

  if (!data) {
    return { ok: false, reason: "not_found" };
  }

  await logAdminAuditEvent(supabase, request, {
    action: "project_idea_deleted",
    resourceType: "saved_project_idea",
    resourceId: projectId,
    metadata: { paperId: data.paper_id, ideaText: data.idea_text },
  });
  refresh();

  return { ok: true };
}
