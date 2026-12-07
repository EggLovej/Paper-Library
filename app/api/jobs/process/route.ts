import { after } from "next/server";

import { runPaperWorker } from "@/lib/jobs/paper-processing-jobs";
import { missingSupabaseResponse } from "@/lib/api/responses";
import { isAdminRequest, isTrustedOriginRequest } from "@/lib/auth/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const maxDuration = 300;

function isBearerAuthorized(request: Request) {
  const cronSecret = process.env.CRON_SECRET;

  return (
    Boolean(cronSecret) &&
    request.headers.get("authorization") === `Bearer ${cronSecret}`
  );
}

function isAuthorized(request: Request) {
  if (!process.env.CRON_SECRET && process.env.NODE_ENV !== "production") {
    return true;
  }

  if (isBearerAuthorized(request)) {
    return true;
  }

  return isTrustedOriginRequest(request) && isAdminRequest(request);
}

// Names the caller in the activity log: the database heartbeat, the daily
// Vercel cron, another holder of the secret, or the signed-in owner.
function getRunSource(request: Request) {
  if (!isBearerAuthorized(request)) {
    return "app";
  }

  const userAgent = request.headers.get("user-agent") ?? "";

  if (userAgent.startsWith("pg_net")) {
    return "heartbeat";
  }

  if (userAgent.startsWith("vercel-cron")) {
    return "daily_cron";
  }

  return "queue_runner";
}

// Answers at once and works through the queue after the response has been
// sent, so a caller with a short timeout (the database heartbeat) is never
// kept waiting for a model call.
export async function POST(request: Request) {
  const startedAtMs = Date.now();

  if (!isAuthorized(request)) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  const source = getRunSource(request);

  after(() =>
    runPaperWorker(supabase, {
      source,
      startedAtMs,
      maxDurationSeconds: maxDuration,
    }),
  );

  return Response.json({ status: "accepted" }, { status: 202 });
}

export async function GET(request: Request) {
  return POST(request);
}
