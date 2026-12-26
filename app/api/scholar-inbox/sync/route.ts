import { after } from "next/server";

import { invalidJsonResponse, missingSupabaseResponse } from "@/lib/api/responses";
import { logAdminAuditEvent } from "@/lib/auth/audit";
import { isAdminRequest, requireAdminRequest } from "@/lib/auth/admin";
import { getErrorMessage } from "@/lib/errors";
import {
  getScholarInboxLoginKey,
  getScholarInboxSyncMode,
  scholarInboxSyncRunsHere,
} from "@/lib/scholar-inbox/config";
import { runScholarInboxSync } from "@/lib/scholar-inbox/run";
import {
  loadSyncOverview,
  queueUnsentRatings,
  resumeSync,
  retryRating,
} from "@/lib/scholar-inbox/store";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
// An action answers at once; the time is for sending ratings afterwards.
export const maxDuration = 120;

// Leaves room for the platform to end the invocation cleanly.
const INVOCATION_MARGIN_MS = 10_000;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SyncRequestBody = {
  action?: unknown;
  paperId?: unknown;
};

async function overviewResponse(
  supabase: NonNullable<ReturnType<typeof createSupabaseServerClient>>,
  extra: Record<string, unknown> = {},
) {
  return Response.json({
    mode: getScholarInboxSyncMode(),
    // Whether a login key is configured, never the key itself.
    loginKeySet: getScholarInboxLoginKey() !== null,
    // False on a preview deployment and wherever the sync was not switched
    // on for this copy of the app: the live site sends, this one does not.
    runsHere: scholarInboxSyncRunsHere(),
    ...(await loadSyncOverview(supabase)),
    ...extra,
  });
}

// How the sync stands: its mode, what waits, what was sent, what failed.
export async function GET(request: Request) {
  if (!isAdminRequest(request)) {
    return Response.json({ error: "Admin login required." }, { status: 401 });
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  try {
    return await overviewResponse(supabase);
  } catch (error) {
    return Response.json(
      {
        error: "The Scholar Inbox sync could not be loaded.",
        details: getErrorMessage(error, "Unknown error."),
      },
      { status: 500 },
    );
  }
}

// The owner's controls:
//   send_unsent  queue the verdicts Scholar Inbox was never sent
//   retry        try one paper again that was not found or refused
//   resume       send again after a pause
export async function POST(request: Request) {
  const startedAtMs = Date.now();
  const unauthorized = requireAdminRequest(request);

  if (unauthorized) {
    return unauthorized;
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  let body: SyncRequestBody;

  try {
    body = (await request.json()) as SyncRequestBody;
  } catch {
    return invalidJsonResponse();
  }

  try {
    let result: Record<string, unknown>;

    if (body.action === "send_unsent") {
      result = { queued: await queueUnsentRatings(supabase) };
    } else if (body.action === "retry") {
      if (typeof body.paperId !== "string" || !UUID_PATTERN.test(body.paperId)) {
        return Response.json(
          { error: "A paper is needed to try again." },
          { status: 400 },
        );
      }

      if (!(await retryRating(supabase, body.paperId))) {
        return Response.json(
          { error: "This paper has nothing to try again." },
          { status: 404 },
        );
      }

      result = { queued: 1 };
    } else if (body.action === "resume") {
      await resumeSync(supabase);
      result = { resumed: true };
    } else {
      return Response.json(
        { error: "Unknown action. Use send_unsent, retry or resume." },
        { status: 400 },
      );
    }

    await logAdminAuditEvent(supabase, request, {
      action: `scholar_inbox_sync_${body.action}`,
      resourceType: body.action === "retry" ? "paper" : "scholar_inbox_sync",
      ...(body.action === "retry" && typeof body.paperId === "string"
        ? { resourceId: body.paperId }
        : {}),
      metadata: result,
    });

    // What was queued goes out right away instead of at the next heartbeat.
    after(() =>
      runScholarInboxSync(supabase, {
        deadlineMs: startedAtMs + maxDuration * 1000 - INVOCATION_MARGIN_MS,
      }),
    );

    return await overviewResponse(supabase, result);
  } catch (error) {
    return Response.json(
      {
        error: "The Scholar Inbox sync could not be changed.",
        details: getErrorMessage(error, "Unknown error."),
      },
      { status: 500 },
    );
  }
}
