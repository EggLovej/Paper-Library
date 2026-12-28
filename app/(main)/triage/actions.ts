"use server";

import { after } from "next/server";

import { logAdminAuditEvent } from "@/lib/auth/audit";
import { isRowId, startOwnerAction } from "@/lib/auth/owner-action";
import { getErrorMessage } from "@/lib/errors";
import { refreshTelegramCard } from "@/lib/telegram/notify";
import type { PaperDetails } from "@/lib/triage/cards";
import { loadPaperDetails } from "@/lib/triage/load";
import { setVerdict } from "@/lib/verdicts";

// "clear" takes a decision back.
const TRIAGE_ACTIONS = ["save", "skip", "later", "clear"] as const;

type TriageAction = (typeof TRIAGE_ACTIONS)[number];

export type DecisionResult =
  | { ok: true }
  | { ok: false; reason: "signed_out" | "not_found" | "failed" };

export async function decidePaper(
  paperId: string,
  action: TriageAction,
): Promise<DecisionResult> {
  const started = await startOwnerAction();

  if (!started.ok) {
    return { ok: false, reason: started.reason };
  }

  if (!isRowId(paperId) || !TRIAGE_ACTIONS.includes(action)) {
    return { ok: false, reason: "failed" };
  }

  const { supabase, request } = started;

  let found: boolean;

  try {
    found = (await setVerdict(supabase, paperId, action, "web")) !== null;
  } catch (error) {
    console.error("A decision from the Triage screen could not be saved", {
      paperId,
      error: getErrorMessage(error, "Unknown error."),
    });

    return { ok: false, reason: "failed" };
  }

  if (!found) {
    return { ok: false, reason: "not_found" };
  }

  // The card in Telegram shows the same decision. It is brought up to date
  // after the answer, so Telegram never slows the screen down.
  after(() => refreshTelegramCard(supabase, paperId));

  await logAdminAuditEvent(supabase, request, {
    action: "paper_verdict_updated",
    resourceType: "paper",
    resourceId: paperId,
    metadata: { verdict: action, source: "app" },
  });

  return { ok: true };
}

// The rest of a paper's brief, for "Details". Null when it cannot be had.
export async function openPaperDetails(
  paperId: string,
): Promise<PaperDetails | null> {
  const started = await startOwnerAction();

  if (!started.ok || !isRowId(paperId)) {
    return null;
  }

  const { supabase } = started;

  try {
    return await loadPaperDetails(supabase, paperId);
  } catch (error) {
    console.error("The details of a paper could not be loaded", {
      paperId,
      error: getErrorMessage(error, "Unknown error."),
    });

    return null;
  }
}
