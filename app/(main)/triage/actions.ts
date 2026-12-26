"use server";

import { headers } from "next/headers";
import { after } from "next/server";

import { logAdminAuditEvent } from "@/lib/auth/audit";
import { isOwnerSignedIn } from "@/lib/auth/session";
import { getErrorMessage } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { refreshTelegramCard } from "@/lib/telegram/notify";
import type { PaperDetails } from "@/lib/triage/cards";
import { loadPaperDetails } from "@/lib/triage/load";
import { setVerdict } from "@/lib/verdicts";

// Anyone can post to a server action, with any arguments. Each one therefore
// checks the session and what it was given before it touches anything.

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// "clear" takes a decision back.
const TRIAGE_ACTIONS = ["save", "skip", "later", "clear"] as const;

type TriageAction = (typeof TRIAGE_ACTIONS)[number];

export type DecisionResult =
  | { ok: true }
  | { ok: false; reason: "signed_out" | "not_found" | "failed" };

function isPaperId(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export async function decidePaper(
  paperId: string,
  action: TriageAction,
): Promise<DecisionResult> {
  if (!(await isOwnerSignedIn())) {
    return { ok: false, reason: "signed_out" };
  }

  const supabase = createSupabaseServerClient();

  if (!supabase || !isPaperId(paperId) || !TRIAGE_ACTIONS.includes(action)) {
    return { ok: false, reason: "failed" };
  }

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

  await logAdminAuditEvent(
    supabase,
    { headers: await headers() },
    {
      action: "paper_verdict_updated",
      resourceType: "paper",
      resourceId: paperId,
      metadata: { verdict: action, source: "app" },
    },
  );

  return { ok: true };
}

// The rest of a paper's brief, for "Details". Null when it cannot be had.
export async function openPaperDetails(
  paperId: string,
): Promise<PaperDetails | null> {
  if (!(await isOwnerSignedIn())) {
    return null;
  }

  const supabase = createSupabaseServerClient();

  if (!supabase || !isPaperId(paperId)) {
    return null;
  }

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
