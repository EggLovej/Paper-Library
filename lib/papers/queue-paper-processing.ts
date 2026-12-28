import { getDefaultAnalysisModel } from "@/lib/analysis/models";
import { logAdminAuditEvent } from "@/lib/auth/audit";
import type { HeaderSource } from "@/lib/auth/request-metadata";
import { enqueuePaperProcessingJob } from "@/lib/jobs/paper-processing-jobs";
import type { SupabaseServerClient } from "@/lib/supabase/server";

// 'retry' takes a paper whose first read failed through the whole process
// again. 'reprocess' has a chosen model read a known paper again.
type QueueMode = "retry" | "reprocess";

type QueueablePaperRow = {
  id: string;
  arxiv_id: string;
  processing_status: string | null;
};

function validateQueueMode(mode: QueueMode, paper: QueueablePaperRow) {
  if (mode === "retry" && paper.processing_status !== "failed") {
    return "Only failed papers can be retried.";
  }

  if (
    mode === "reprocess" &&
    (paper.processing_status === "pending" ||
      paper.processing_status === "processing")
  ) {
    return "This paper is already queued or processing.";
  }

  return null;
}

// What became of a request to read a paper again. "refused" is a request that
// does not fit the paper's state; its message is meant for the owner.
export type QueueResult =
  | { status: "queued"; jobId: string }
  | { status: "not_found" }
  | { status: "refused"; message: string }
  | { status: "failed"; message: string };

export async function queuePaperForProcessing({
  mode,
  model = null,
  paperId,
  request,
  supabase,
}: {
  mode: QueueMode;
  // For 'reprocess': the model that should read the paper. Without one, the
  // default model reads.
  model?: string | null;
  paperId: string;
  // Where the request came from, for the audit trail.
  request: HeaderSource;
  supabase: SupabaseServerClient;
}): Promise<QueueResult> {
  const { data: paper, error: loadError } = await supabase
    .from("papers")
    .select("id, arxiv_id, processing_status")
    .eq("id", paperId)
    .maybeSingle<QueueablePaperRow>();

  if (loadError) {
    return { status: "failed", message: loadError.message };
  }

  if (!paper) {
    return { status: "not_found" };
  }

  const invalidQueueReason = validateQueueMode(mode, paper);

  if (invalidQueueReason) {
    return { status: "refused", message: invalidQueueReason };
  }

  const readingModel =
    mode === "reprocess" ? (model ?? getDefaultAnalysisModel()) : null;
  const kind = mode === "reprocess" ? "analyze" : "process";
  let job: Awaited<ReturnType<typeof enqueuePaperProcessingJob>>;

  try {
    job = await enqueuePaperProcessingJob(
      supabase,
      paper.id,
      paper.arxiv_id,
      kind,
      readingModel,
    );
  } catch (enqueueError) {
    return {
      status: "failed",
      message:
        enqueueError instanceof Error
          ? enqueueError.message
          : "Unknown queue error.",
    };
  }

  // Another job of the paper is running right now and will not do what was
  // asked for. Marking the paper as waiting would leave it waiting for good.
  if (job.kind !== kind) {
    return {
      status: "refused",
      message: "This paper is being worked on right now. Try again in a minute.",
    };
  }

  const { error: updateError } = await supabase
    .from("papers")
    .update({
      // What the paper already has stays in place until the new read is in.
      processing_status: "pending",
      processing_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", paper.id);

  if (updateError) {
    return { status: "failed", message: updateError.message };
  }

  await logAdminAuditEvent(supabase, request, {
    action: mode === "retry" ? "paper_retry_queued" : "paper_reprocess_queued",
    resourceType: "paper",
    resourceId: paper.id,
    metadata: {
      source: "app",
      jobId: job.id,
      arxivId: paper.arxiv_id,
      ...(readingModel ? { model: readingModel } : {}),
    },
  });

  return { status: "queued", jobId: job.id };
}
