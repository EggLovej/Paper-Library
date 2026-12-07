import { after } from "next/server";

import {
  MAX_PROFILE_LENGTH,
  loadInterestProfile,
  saveInterestProfile,
} from "@/lib/analysis/profile";
import {
  invalidJsonResponse,
  missingSupabaseResponse,
} from "@/lib/api/responses";
import {
  isAdminRequest,
  requireAdminRequest,
  unauthorizedResponse,
} from "@/lib/auth/admin";
import { logAdminAuditEvent } from "@/lib/auth/audit";
import { getErrorMessage } from "@/lib/errors";
import { runPaperWorker } from "@/lib/jobs/paper-processing-jobs";
import { queueRescoreForWaitingPapers } from "@/lib/papers/queue-rescore";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
// Saving answers at once; the time is for judging the waiting papers again.
export const maxDuration = 300;

// The interest profile is private: it is only ever returned to the owner.
export async function GET(request: Request) {
  if (!isAdminRequest(request)) {
    return unauthorizedResponse();
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  try {
    return Response.json({ profile: await loadInterestProfile(supabase) });
  } catch (error) {
    return Response.json(
      {
        error: "The interest profile could not be loaded.",
        details: getErrorMessage(error, "Unknown error."),
      },
      { status: 500 },
    );
  }
}

export async function PUT(request: Request) {
  const startedAtMs = Date.now();
  const unauthorized = requireAdminRequest(request);

  if (unauthorized) {
    return unauthorized;
  }

  let body: { statement?: unknown };

  try {
    body = (await request.json()) as { statement?: unknown };
  } catch {
    return invalidJsonResponse();
  }

  const statement =
    typeof body.statement === "string" ? body.statement.trim() : "";

  if (statement.length === 0) {
    return Response.json(
      { error: "Write a sentence or two about what you want to read." },
      { status: 400 },
    );
  }

  if (statement.length > MAX_PROFILE_LENGTH) {
    return Response.json(
      {
        error: `Keep the profile under ${MAX_PROFILE_LENGTH} characters.`,
      },
      { status: 400 },
    );
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  try {
    const { profile, changed } = await saveInterestProfile(supabase, statement);
    const queued = changed
      ? await queueRescoreForWaitingPapers(supabase, profile.version)
      : 0;

    if (changed) {
      // The statement itself stays out of the audit trail.
      await logAdminAuditEvent(supabase, request, {
        action: "interest_profile_updated",
        resourceType: "app_settings",
        metadata: { source: "app", version: profile.version, queued },
      });
    }

    if (queued > 0) {
      after(() =>
        runPaperWorker(supabase, {
          source: "app",
          startedAtMs,
          maxDurationSeconds: maxDuration,
        }),
      );
    }

    return Response.json({ profile, changed, queued });
  } catch (error) {
    return Response.json(
      {
        error: "The interest profile could not be saved.",
        details: getErrorMessage(error, "Unknown error."),
      },
      { status: 500 },
    );
  }
}
