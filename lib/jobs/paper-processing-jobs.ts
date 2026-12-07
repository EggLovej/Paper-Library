import { logSystemAuditEvent } from "@/lib/auth/audit";
import { getPaperProcessingFailureDisposition } from "@/lib/jobs/paper-processing-policy";
import { processPaper } from "@/lib/paper-processing";
import type { Database } from "@/lib/supabase/database.types";
import type { SupabaseServerClient } from "@/lib/supabase/server";

type ClaimedPaperProcessingJob =
  Database["public"]["Functions"]["claim_next_paper_processing_job"]["Returns"][number];

type ProcessPaperProcessingJobsOptions = {
  source?: string;
};

type PaperProcessingJobResult = {
  jobId: string;
  paperId: string;
  arxivId: string;
  status: "completed" | "retry_scheduled" | "failed" | "lease_lost";
  nextRunAfter?: string;
  error?: string;
};

// A worker that has not finished after this long is considered dead and its
// job is handed out again. Longer than the longest allowed request.
const STALE_LOCK_MS = 15 * 60_000;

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
    .insert({
      paper_id: paperId,
      arxiv_id: arxivId,
      status: "pending",
    })
    .select("id, status")
    .single<{ id: string; status: string }>();

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

// Claiming, stale-lock recovery and the attempt limit are one transaction in
// the database function, so two workers can never take the same job.
async function claimNextPaperProcessingJob(supabase: SupabaseServerClient) {
  const { data, error } = await supabase.rpc(
    "claim_next_paper_processing_job",
    { p_stale_before: new Date(Date.now() - STALE_LOCK_MS).toISOString() },
  );

  if (error) {
    throw new Error(error.message);
  }

  return data?.[0] ?? null;
}

type JobSettlement = {
  jobStatus: "completed" | "pending" | "failed";
  paperStatus?: "pending" | "failed";
  error: string | null;
  runAfter?: string;
};

// Writes the outcome of a claimed job. The claim token makes this a no-op when
// the job was handed to another worker in the meantime; the return value says
// whether this worker still owned it.
async function settleJob(
  supabase: SupabaseServerClient,
  job: ClaimedPaperProcessingJob,
  settlement: JobSettlement,
) {
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("paper_processing_jobs")
    .update({
      status: settlement.jobStatus,
      ...(settlement.runAfter ? { run_after: settlement.runAfter } : {}),
      completed_at: settlement.jobStatus === "pending" ? null : now,
      locked_at: null,
      claim_token: null,
      last_error: settlement.error,
      updated_at: now,
    })
    .eq("id", job.job_id)
    .eq("claim_token", job.claim_token)
    .select("id")
    .maybeSingle<{ id: string }>();

  if (error) {
    throw new Error(error.message);
  }

  if (!data) {
    return false;
  }

  if (settlement.paperStatus) {
    const { error: paperError } = await supabase
      .from("papers")
      .update({
        processing_status: settlement.paperStatus,
        processing_error: settlement.error,
        updated_at: now,
      })
      .eq("id", job.paper_id);

    if (paperError) {
      throw new Error(paperError.message);
    }
  }

  return true;
}

async function processClaimedJob(
  supabase: SupabaseServerClient,
  job: ClaimedPaperProcessingJob,
  source: string,
): Promise<PaperProcessingJobResult> {
  const auditMetadata = {
    source,
    paperId: job.paper_id,
    arxivId: job.arxiv_id,
    attempt: job.attempts,
  };
  const identity = {
    jobId: job.job_id,
    paperId: job.paper_id,
    arxivId: job.arxiv_id,
  };

  await logSystemAuditEvent(supabase, {
    action: "paper_processing_job_claimed",
    resourceType: "paper_processing_job",
    resourceId: job.job_id,
    metadata: auditMetadata,
  });

  const result = await processPaper(supabase, job.paper_id, job.arxiv_id);
  let outcome: PaperProcessingJobResult;
  let ownedJob: boolean;

  if (result.status === "completed") {
    ownedJob = await settleJob(supabase, job, {
      jobStatus: "completed",
      error: null,
    });
    outcome = { ...identity, status: "completed" };
  } else {
    const disposition = getPaperProcessingFailureDisposition({
      attempts: job.attempts,
      maxAttempts: job.max_attempts,
      retryable: result.retryable,
    });

    if (disposition.outcome === "retry") {
      ownedJob = await settleJob(supabase, job, {
        jobStatus: "pending",
        paperStatus: "pending",
        error: result.error,
        runAfter: disposition.nextRunAfter,
      });
      outcome = {
        ...identity,
        status: "retry_scheduled",
        nextRunAfter: disposition.nextRunAfter,
        error: result.error,
      };
    } else {
      ownedJob = await settleJob(supabase, job, {
        jobStatus: "failed",
        paperStatus: "failed",
        error: result.error,
      });
      outcome = { ...identity, status: "failed", error: result.error };
    }

    if (ownedJob) {
      await logSystemAuditEvent(supabase, {
        action:
          disposition.outcome === "retry"
            ? "paper_processing_job_retry_scheduled"
            : "paper_processing_job_failed",
        resourceType: "paper_processing_job",
        resourceId: job.job_id,
        metadata: {
          ...auditMetadata,
          ...(disposition.outcome === "retry"
            ? { nextRunAfter: disposition.nextRunAfter }
            : { reason: disposition.reason }),
          error: result.error,
        },
      });
    }
  }

  if (!ownedJob) {
    await logSystemAuditEvent(supabase, {
      action: "paper_processing_job_lease_lost",
      resourceType: "paper_processing_job",
      resourceId: job.job_id,
      metadata: auditMetadata,
    });

    return { ...identity, status: "lease_lost" };
  }

  if (outcome.status === "completed") {
    await logSystemAuditEvent(supabase, {
      action: "paper_processing_job_completed",
      resourceType: "paper_processing_job",
      resourceId: job.job_id,
      metadata: auditMetadata,
    });
  }

  return outcome;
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

    results.push(await processClaimedJob(supabase, job, source));
  }

  return results;
}
