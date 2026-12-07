import { logSystemAuditEvent } from "@/lib/auth/audit";
import { getErrorMessage } from "@/lib/errors";
import { getPaperProcessingFailureDisposition } from "@/lib/jobs/paper-processing-policy";
import { runJobSteps, runWorkerLoop } from "@/lib/jobs/worker";
import {
  fillMissingPaperMetadata,
  readPaper,
  scorePaper,
  sendPaperReport,
} from "@/lib/paper-processing";
import {
  PaperRefusedError,
  classifyPaperProcessingError,
} from "@/lib/paper-processing-errors";
import type { Database } from "@/lib/supabase/database.types";
import type { SupabaseServerClient } from "@/lib/supabase/server";

type ClaimedPaperProcessingJob =
  Database["public"]["Functions"]["claim_next_paper_processing_job"]["Returns"][number];

type PaperProcessingJobResult = {
  jobId: string;
  paperId: string;
  arxivId: string;
  status: "completed" | "retry_scheduled" | "failed" | "lease_lost";
  // The step that failed, for the two failure outcomes.
  step?: string;
  nextRunAfter?: string;
  error?: string;
};

// A worker that has not finished after this long is considered dead and its
// job is handed out again. Longer than the longest allowed request (300 s);
// the database heartbeat uses the same age to decide that a job needs help.
const STALE_LOCK_MS = 7 * 60_000;

// The platform ends an invocation at the route's maxDuration. The worker
// plans against a slightly earlier moment.
const INVOCATION_MARGIN_MS = 10_000;

// The steps of a job, in order. A job records the ones it has finished, so
// another attempt continues after the last finished step.
const STEP_READ = "read";
const STEP_SCORE = "score";
const STEP_NOTIFY = "notify";

// 'process' takes a paper from the PDF to the report. 'rescore' only judges
// an already read paper again, after the interest profile has changed.
export type PaperJobKind = "process" | "rescore";

export async function enqueuePaperProcessingJob(
  supabase: SupabaseServerClient,
  paperId: string,
  arxivId: string,
  kind: PaperJobKind = "process",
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
      kind,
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
  paperStatus?: "pending" | "failed" | "refused";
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

async function loadJobProgress(
  supabase: SupabaseServerClient,
  jobId: string,
) {
  const { data, error } = await supabase
    .from("paper_processing_jobs")
    .select("completed_steps, kind")
    .eq("id", jobId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return {
    completedSteps: data?.completed_steps ?? [],
    kind: (data?.kind === "rescore" ? "rescore" : "process") as PaperJobKind,
  };
}

// Records the finished steps on the job. Like every write of a claimed job it
// only succeeds while this worker still holds the claim.
async function recordCompletedSteps(
  supabase: SupabaseServerClient,
  job: ClaimedPaperProcessingJob,
  completedSteps: string[],
) {
  const { data, error } = await supabase
    .from("paper_processing_jobs")
    .update({
      completed_steps: completedSteps,
      updated_at: new Date().toISOString(),
    })
    .eq("id", job.job_id)
    .eq("claim_token", job.claim_token)
    .select("id")
    .maybeSingle<{ id: string }>();

  if (error) {
    throw new Error(error.message);
  }

  return Boolean(data);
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

  const { completedSteps, kind } = await loadJobProgress(supabase, job.job_id);
  const scoreStep = {
    name: STEP_SCORE,
    run: () => scorePaper(supabase, job.paper_id),
  };
  const stepsResult = await runJobSteps({
    completedSteps,
    steps:
      kind === "rescore"
        ? [scoreStep]
        : [
            {
              name: STEP_READ,
              run: () => readPaper(supabase, job.paper_id, job.arxiv_id),
            },
            scoreStep,
            {
              name: STEP_NOTIFY,
              run: () => sendPaperReport(supabase, job.paper_id),
            },
          ],
    recordStepCompleted: (_step, allCompleted) =>
      recordCompletedSteps(supabase, job, allCompleted),
  });

  let outcome: PaperProcessingJobResult;
  let ownedJob: boolean;

  if (stepsResult.status === "lease_lost") {
    ownedJob = false;
    outcome = { ...identity, status: "lease_lost" };
  } else if (stepsResult.status === "completed") {
    ownedJob = await settleJob(supabase, job, {
      jobStatus: "completed",
      error: null,
    });
    outcome = { ...identity, status: "completed" };
  } else {
    const { message, retryable } = classifyPaperProcessingError(
      stepsResult.error,
    );
    const disposition = getPaperProcessingFailureDisposition({
      attempts: job.attempts,
      maxAttempts: job.max_attempts,
      retryable,
    });
    // Once the paper has been read it stays readable in the library whatever
    // happens to the later steps, so only a failed read changes its status.
    const readFailed = stepsResult.step === STEP_READ;

    if (disposition.outcome === "retry") {
      ownedJob = await settleJob(supabase, job, {
        jobStatus: "pending",
        ...(readFailed ? { paperStatus: "pending" as const } : {}),
        error: message,
        runAfter: disposition.nextRunAfter,
      });
      outcome = {
        ...identity,
        status: "retry_scheduled",
        step: stepsResult.step,
        nextRunAfter: disposition.nextRunAfter,
        error: message,
      };
    } else {
      ownedJob = await settleJob(supabase, job, {
        jobStatus: "failed",
        ...(readFailed
          ? {
              paperStatus:
                stepsResult.error instanceof PaperRefusedError
                  ? ("refused" as const)
                  : ("failed" as const),
            }
          : {}),
        error: message,
      });
      outcome = {
        ...identity,
        status: "failed",
        step: stepsResult.step,
        error: message,
      };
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
          step: stepsResult.step,
          ...(disposition.outcome === "retry"
            ? { nextRunAfter: disposition.nextRunAfter }
            : { reason: disposition.reason }),
          error: message,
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
      metadata: { ...auditMetadata, kind, steps: stepsResult.ran },
    });
  }

  return outcome;
}

type PaperWorkerOptions = {
  // Who started this run; recorded with every event it writes.
  source: string;
  // When the request that carries this run started, and the maxDuration of
  // its route in seconds.
  startedAtMs: number;
  maxDurationSeconds: number;
};

// Works through due jobs for as long as another one still fits into the
// invocation. Meant to run after the response has been sent (`after()` in a
// route), so it reports failures instead of throwing them.
export async function runPaperWorker(
  supabase: SupabaseServerClient,
  { source, startedAtMs, maxDurationSeconds }: PaperWorkerOptions,
) {
  try {
    // Titles should not have to wait for the papers to be read. A failed
    // lookup is only a delay: the next run asks again.
    await fillMissingPaperMetadata(supabase).catch((error: unknown) => {
      console.warn("Paper titles could not be loaded from arXiv", {
        error: getErrorMessage(error, "Unknown error."),
      });
    });

    const results = await runWorkerLoop({
      deadlineMs:
        startedAtMs + maxDurationSeconds * 1000 - INVOCATION_MARGIN_MS,
      processNextJob: async () => {
        const job = await claimNextPaperProcessingJob(supabase);

        return job ? processClaimedJob(supabase, job, source) : null;
      },
    });

    if (results.length > 0) {
      await logSystemAuditEvent(supabase, {
        action: "processing_queue_run",
        resourceType: "paper_processing_jobs",
        metadata: {
          source,
          processed: results.length,
          outcomes: results.map((result) => result.status),
        },
      });
    }

    return results;
  } catch (error) {
    const message = getErrorMessage(error, "The paper worker failed.");

    console.error("Paper worker run failed", { source, error: message });
    await logSystemAuditEvent(supabase, {
      action: "processing_queue_failed",
      resourceType: "paper_processing_jobs",
      metadata: { source, error: message },
    });

    return [];
  }
}
