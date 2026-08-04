import { processPaperProcessingJobs } from "@/lib/jobs/paper-processing-jobs";
import { getPublicPaperProcessingResult } from "@/lib/jobs/paper-processing-result";
import {
  missingSupabaseResponse,
  safeApiErrorResponse,
} from "@/lib/api/responses";
import { logAdminAuditEvent } from "@/lib/auth/audit";
import {
  isAdminRequest,
  isBearerTokenAuthorized,
  isTrustedOriginRequest,
} from "@/lib/auth/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const maxDuration = 300;
const MAX_JOBS_PER_REQUEST = 1;

function isAuthorized(request: Request) {
  const cronSecret = process.env.CRON_SECRET;

  if (!cronSecret && process.env.NODE_ENV !== "production") {
    return true;
  }

  if (isBearerTokenAuthorized(request, cronSecret)) {
    return true;
  }

  return isTrustedOriginRequest(request) && isAdminRequest(request);
}

function isBearerAuthorized(request: Request) {
  const cronSecret = process.env.CRON_SECRET;

  return isBearerTokenAuthorized(request, cronSecret);
}

function getLimit(request: Request) {
  const url = new URL(request.url);
  const limitParam = url.searchParams.get("limit") ?? "1";

  if (limitParam === "all") {
    return MAX_JOBS_PER_REQUEST;
  }

  const parsedLimit = Number(limitParam);

  if (!Number.isInteger(parsedLimit)) {
    return 1;
  }

  return Math.min(Math.max(parsedLimit, 1), MAX_JOBS_PER_REQUEST);
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  let results: Awaited<ReturnType<typeof processPaperProcessingJobs>>;
  const mode = isBearerAuthorized(request) ? "bearer" : "admin";

  try {
    results = await processPaperProcessingJobs(supabase, getLimit(request), {
      source: mode === "bearer" ? "queue_runner" : "app",
      signal: request.signal,
    });
  } catch (error) {
    return safeApiErrorResponse(error, {
      context: "run paper processing jobs",
      fallbackCode: "PROCESSING_RUN_FAILED",
      fallbackMessage: "The processing queue could not be run.",
    });
  }

  await logAdminAuditEvent(supabase, request, {
    action: "processing_queue_run",
    resourceType: "paper_processing_jobs",
    metadata: {
      source: mode === "bearer" ? "queue_runner" : "app",
      processed: results.length,
      mode,
    },
  });

  return Response.json({
    processed: results.length,
    results: results.map(getPublicPaperProcessingResult),
  });
}

export async function GET(request: Request) {
  return POST(request);
}
