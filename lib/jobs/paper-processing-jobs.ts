import { logSystemAuditEvent } from "@/lib/auth/audit";
import { processPaper } from "@/lib/paper-processing";
import type { SupabaseServerClient } from "@/lib/supabase/server";

import {
  createPaperProcessingJobInsert,
  getPaperProcessingFailureDisposition,
} from "./paper-processing-policy";

type PaperProcessingJob = {
  id: string;
  paper_id: string;
  arxiv_id: string;
  attempts: number;
  max_attempts: number;
  locked_at: string;
  claim_token: string;
};

type ClaimedPaperProcessingJobRow = {
  job_id: string;
  paper_id: string;
  arxiv_id: string;
  attempts: number;
  max_attempts: number;
  locked_at: string;
  claim_token: string;
};

type ProcessPaperProcessingJobsOptions = {
  source?: string;
};

export async function enqueuePaperProcessingJob(
  supabase: SupabaseServerClient,
  paperId: string,
  arxivId: string,
) {
  const { data: existingJob, error: existingJobError } = await supabase
    .from("paper_processing_jobs")
    .select("id, status")
    .eq("paper_id", paperId)
    .in("status", ["pending", "processing"])
    .maybeSingle<{ id: string; status: string }>();

  if (existingJobError) {
    throw new Error(existingJobError.message);
  }

  if (existingJob) {
    return existingJob;
  }

  const { data, error } = await supabase
    .from("paper_processing_jobs")
    .insert(createPaperProcessingJobInsert(paperId, arxivId))
    .select("id, status")
    .single<{ id: string; status: string }>();

  if (error) {
    // The partial unique index is the final concurrency guard. If another
    // request won the insert race, return that active job idempotently.
    if (error.code === "23505") {
      const { data: concurrentJob, error: concurrentJobError } = await supabase
        .from("paper_processing_jobs")
        .select("id, status")
        .eq("paper_id", paperId)
        .in("status", ["pending", "processing"])
        .maybeSingle<{ id: string; status: string }>();

      if (concurrentJobError) {
        throw new Error(concurrentJobError.message);
      }

      if (concurrentJob) {
        return concurrentJob;
      }
    }

    throw new Error(error.message);
  }

  return data;
}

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

  const claimedJob = (data as ClaimedPaperProcessingJobRow[] | null)?.[0];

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
  const { data, error } = await supabase
    .from("paper_processing_jobs")
    .update({
      status: "completed",
      completed_at: new Date().toISOString(),
      locked_at: null,
      claim_token: null,
      last_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", job.id)
    .eq("status", "processing")
    .eq("claim_token", job.claim_token)
    .select("id")
    .maybeSingle<{ id: string }>();

  if (error) {
    throw new Error(error.message);
  }

  return Boolean(data);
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
  const updatedAt = new Date().toISOString();

  const { data, error } = await supabase
    .from("paper_processing_jobs")
    .update({
      status: terminal ? "failed" : "pending",
      ...(disposition.outcome === "retry"
        ? { run_after: disposition.nextRunAfter }
        : {}),
      locked_at: null,
      claim_token: null,
      completed_at: terminal ? updatedAt : null,
      last_error: errorMessage,
      updated_at: updatedAt,
    })
    .eq("id", job.id)
    .eq("status", "processing")
    .eq("claim_token", job.claim_token)
    .select("id")
    .maybeSingle<{ id: string }>();

  if (error) {
    throw new Error(error.message);
  }

  if (!data) {
    return { outcome: "lease_lost" as const };
  }

  const { error: paperError } = await supabase
    .from("papers")
    .update({
      processing_status: terminal ? "failed" : "pending",
      processing_error: errorMessage,
      updated_at: updatedAt,
    })
    .eq("id", job.paper_id);

  if (paperError) {
    throw new Error(paperError.message);
  }

  return disposition;
}

export async function processPaperProcessingJobs(
  supabase: SupabaseServerClient,
  limit = 1,
  options: ProcessPaperProcessingJobsOptions = {},
) {
  const source = options.source ?? "queue_runner";
  const results: Array<{
    jobId: string;
    paperId: string;
    arxivId: string;
    status: string;
    nextRunAfter?: string;
    error?: string;
    generationRunId?: string;
    reportEmailStatus?: string;
  }> = [];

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

    const result = await processPaper(supabase, job.paper_id, job.arxiv_id);
    let resultStatus: string;
    let nextRunAfter: string | undefined;

    if (result.status === "completed") {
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
      ...(result.error ? { error: result.error } : {}),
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
