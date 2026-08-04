import { logSystemAuditEvent } from "@/lib/auth/audit";
import { processPaper } from "@/lib/paper-processing";
import type { Tables } from "@/lib/supabase/database.types";
import type { SupabaseServerClient } from "@/lib/supabase/server";

import { getPaperProcessingFailureDisposition } from "./paper-processing-policy";
import type { PaperProcessingJobResult } from "./paper-processing-result";

type PaperProcessingJob = Pick<
  Tables<"paper_processing_jobs">,
  "id" | "paper_id" | "arxiv_id" | "attempts" | "max_attempts"
> & {
  locked_at: string;
  claim_token: string;
};

type ProcessPaperProcessingJobsOptions = {
  source?: string;
  signal?: AbortSignal;
};

async function claimNextPaperProcessingJob(supabase: SupabaseServerClient) {
  const staleLockCutoff = new Date(Date.now() - 15 * 60_000).toISOString();

  const { data, error: claimError } = await supabase.rpc(
    "claim_next_paper_processing_job",
    {
      p_stale_before: staleLockCutoff,
    },
  );

  if (claimError) {
    throw new Error(claimError.message);
  }

  const claimedJob = data?.[0];

  if (!claimedJob) {
    return null;
  }

  return {
    id: claimedJob.job_id,
    paper_id: claimedJob.paper_id,
    arxiv_id: claimedJob.arxiv_id,
    attempts: claimedJob.attempts,
    max_attempts: claimedJob.max_attempts,
    locked_at: claimedJob.locked_at,
    claim_token: claimedJob.claim_token,
  } satisfies PaperProcessingJob;
}

async function markJobCompleted(
  supabase: SupabaseServerClient,
  job: PaperProcessingJob,
) {
  const { data, error } = await supabase.rpc(
    "complete_paper_processing_attempt",
    {
      p_job_id: job.id,
      p_claim_token: job.claim_token,
    },
  );

  if (error) {
    throw new Error(error.message);
  }

  return data === true;
}

async function markJobFailed(
  supabase: SupabaseServerClient,
  job: PaperProcessingJob,
  errorMessage: string,
  retryable: boolean,
) {
  const disposition = getPaperProcessingFailureDisposition({
    attempts: job.attempts,
    maxAttempts: job.max_attempts,
    retryable,
  });
  const terminal = disposition.outcome === "failed";
  const { data, error } = await supabase.rpc(
    "fail_paper_processing_attempt",
    {
      p_job_id: job.id,
      p_claim_token: job.claim_token,
      p_terminal: terminal,
      p_error: errorMessage,
      ...(disposition.outcome === "retry"
        ? { p_next_run_after: disposition.nextRunAfter }
        : {}),
    },
  );

  if (error) {
    throw new Error(error.message);
  }

  if (data !== true) {
    return { outcome: "lease_lost" as const };
  }

  return disposition;
}

export async function processPaperProcessingJobs(
  supabase: SupabaseServerClient,
  limit = 1,
  options: ProcessPaperProcessingJobsOptions = {},
) {
  const source = options.source ?? "queue_runner";
  const results: PaperProcessingJobResult[] = [];

  for (let index = 0; index < limit; index += 1) {
    const job = await claimNextPaperProcessingJob(supabase);

    if (!job) {
      break;
    }

    await logSystemAuditEvent(supabase, {
      action: "paper_processing_job_claimed",
      resourceType: "paper_processing_job",
      resourceId: job.id,
      metadata: {
        source,
        paperId: job.paper_id,
        arxivId: job.arxiv_id,
        attempt: job.attempts,
        maxAttempts: job.max_attempts,
      },
    });

    const result = await processPaper(supabase, {
      jobId: job.id,
      paperId: job.paper_id,
      arxivId: job.arxiv_id,
      claimToken: job.claim_token,
    }, {
      signal: options.signal,
    });
    let resultStatus: string;
    let nextRunAfter: string | undefined;

    if (result.status === "lease_lost") {
      resultStatus = "lease_lost";
      await logSystemAuditEvent(supabase, {
        action: "paper_processing_job_lease_lost",
        resourceType: "paper_processing_job",
        resourceId: job.id,
        metadata: {
          source,
          paperId: job.paper_id,
          arxivId: job.arxiv_id,
          attempt: job.attempts,
          maxAttempts: job.max_attempts,
          generationRunId: result.generationRunId,
          errorCode: result.errorCode,
        },
      });
    } else if (result.status === "completed") {
      const finalized = await markJobCompleted(supabase, job);
      resultStatus = finalized ? "completed" : "lease_lost";
      await logSystemAuditEvent(supabase, {
        action: finalized
          ? "paper_processing_job_completed"
          : "paper_processing_job_lease_lost",
        resourceType: "paper_processing_job",
        resourceId: job.id,
        metadata: {
          source,
          paperId: job.paper_id,
          arxivId: job.arxiv_id,
          attempt: job.attempts,
          maxAttempts: job.max_attempts,
          generationRunId: result.generationRunId,
          reportEmailStatus: result.reportEmail.status,
        },
      });
    } else {
      const disposition = await markJobFailed(
        supabase,
        job,
        result.error ?? "Unknown processing error.",
        result.retryable,
      );
      nextRunAfter =
        disposition.outcome === "retry"
          ? disposition.nextRunAfter
          : undefined;
      resultStatus =
        disposition.outcome === "retry"
          ? "retry_scheduled"
          : disposition.outcome;
      await logSystemAuditEvent(supabase, {
        action:
          disposition.outcome === "retry"
            ? "paper_processing_job_retry_scheduled"
            : disposition.outcome === "failed"
              ? "paper_processing_job_failed"
              : "paper_processing_job_lease_lost",
        resourceType: "paper_processing_job",
        resourceId: job.id,
        metadata: {
          source,
          paperId: job.paper_id,
          arxivId: job.arxiv_id,
          attempt: job.attempts,
          maxAttempts: job.max_attempts,
          nextRunAfter,
          retryable: result.retryable,
          generationRunId: result.generationRunId,
          ...(disposition.outcome === "failed"
            ? { reason: disposition.reason }
            : {}),
          error: result.error ?? "Unknown processing error.",
        },
      });
    }

    results.push({
      jobId: job.id,
      paperId: job.paper_id,
      arxivId: job.arxiv_id,
      status: resultStatus,
      ...(nextRunAfter ? { nextRunAfter } : {}),
      ...("error" in result && result.error ? { error: result.error } : {}),
      ...("errorCode" in result && result.errorCode
        ? { errorCode: result.errorCode }
        : {}),
      ...(result.generationRunId
        ? { generationRunId: result.generationRunId }
        : {}),
      ...(result.status === "completed"
        ? { reportEmailStatus: result.reportEmail.status }
        : {}),
    });
  }

  return results;
}
