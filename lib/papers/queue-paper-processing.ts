import {
  missingSupabaseResponse,
  safeApiErrorResponse,
} from "@/lib/api/responses";
import { requireAdminRequest } from "@/lib/auth/admin";
import { logAdminAuditEvent } from "@/lib/auth/audit";
import {
  createSupabaseServerClient,
  type SupabaseServerClient,
} from "@/lib/supabase/server";

type QueueMode = "retry" | "reprocess";

const LATEST_JOB_COLUMNS =
  "id, paper_id, status, attempts, max_attempts, run_after, locked_at, completed_at, last_error, created_at, updated_at";

const QUEUED_PAPER_COLUMNS =
  "id, arxiv_id, url, title, authors, abstract, summary_overview, summary_overview_easy, summary_overview_caveman, summary_contributions, summary_contributions_easy, summary_contributions_caveman, summary_prior_work_delta, summary_prior_work_delta_easy, summary_prior_work_delta_caveman, summary_project_ideas, rating, processing_status, processing_error, processing_model, source, source_paper_id, source_message_id, report_email_sent_at, report_email_error, created_at, updated_at";

async function queuePaperForProcessing({
  mode,
  paperId,
  request,
  supabase,
}: {
  mode: QueueMode;
  paperId: string;
  request: Request;
  supabase: SupabaseServerClient;
}) {
  const { data, error: queueError } = await supabase.rpc(
    "queue_paper_processing",
    {
      p_paper_id: paperId,
      p_mode: mode,
    },
  );

  if (queueError) {
    return safeApiErrorResponse(queueError, {
      context: `queue paper processing (${mode})`,
      fallbackCode: "PROCESSING_QUEUE_FAILED",
      fallbackMessage: "Processing could not be queued.",
    });
  }

  const transaction = data?.[0];

  if (!transaction) {
    return Response.json(
      { error: "Processing could not be queued." },
      { status: 500 },
    );
  }

  if (transaction.outcome === "not_found") {
    return Response.json({ error: "Paper not found." }, { status: 404 });
  }

  if (transaction.outcome === "invalid_state") {
    return Response.json(
      { error: transaction.error_message ?? "The paper cannot be queued." },
      { status: 400 },
    );
  }

  if (!transaction.job_id) {
    return Response.json(
      { error: "Processing could not be queued." },
      { status: 500 },
    );
  }

  const { data: updatedPaper, error: loadError } = await supabase
    .from("papers")
    .select(QUEUED_PAPER_COLUMNS)
    .eq("id", paperId)
    .single();

  if (loadError) {
    return safeApiErrorResponse(loadError, {
      context: `load queued paper (${mode})`,
      fallbackCode: "QUEUED_PAPER_LOAD_FAILED",
      fallbackMessage:
        "The paper was queued, but its updated state could not be loaded.",
    });
  }

  const { data: latestJob } = await supabase
    .from("paper_processing_jobs")
    .select(LATEST_JOB_COLUMNS)
    .eq("id", transaction.job_id)
    .maybeSingle();

  await logAdminAuditEvent(supabase, request, {
    action: mode === "retry" ? "paper_retry_queued" : "paper_reprocess_queued",
    resourceType: "paper",
    resourceId: paperId,
    metadata: {
      source: "app",
      jobId: transaction.job_id,
      arxivId: updatedPaper.arxiv_id,
    },
  });

  return Response.json(
    {
      status: "queued",
      paper: {
        ...updatedPaper,
        latest_job: latestJob ?? null,
      },
      jobId: transaction.job_id,
    },
    { status: 202 },
  );
}

export function createQueuePaperProcessingRoute(mode: QueueMode) {
  return async function POST(
    request: Request,
    context: { params: Promise<{ id: string }> },
  ) {
    const unauthorized = requireAdminRequest(request);

    if (unauthorized) {
      return unauthorized;
    }

    const { id } = await context.params;
    const supabase = createSupabaseServerClient();

    if (!supabase) {
      return missingSupabaseResponse();
    }

    return queuePaperForProcessing({
      mode,
      paperId: id,
      request,
      supabase,
    });
  };
}
