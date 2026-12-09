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
import { announcePaper, isTelegramRefusal } from "@/lib/telegram/notify";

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

// 'process' takes a new paper from the PDF to the report. 'analyze' reads a
// known paper again with a chosen model and sends no report. 'rescore' only
// judges an already read paper again, after the interest profile has changed.
export type PaperJobKind = "process" | "rescore" | "analyze";

const JOB_KINDS: readonly PaperJobKind[] = ["process", "rescore", "analyze"];

// The owner asked for an 'analyze' job and is waiting for it, so it gets one
// more try after two minutes and then reports back, instead of the hours a
// new paper is given.
const ANALYZE_MAX_ATTEMPTS = 2;

type QueuedJob = { id: string; status: string; kind: string };

// Queues a job for the paper and returns it. A paper has at most one job
// under way, so when there is one already it is returned instead: callers
// that need a particular kind have to look at the kind they got.
export async function enqueuePaperProcessingJob(
  supabase: SupabaseServerClient,
  paperId: string,
  arxivId: string,
  kind: PaperJobKind = "process",
  // The model that should read the paper; without one, the default at the
  // time the job runs.
  model: string | null = null,
): Promise<QueuedJob> {
  const { data: existingJob, error: existingJobError } = await supabase
    .from("paper_processing_jobs")
    .select("id, status, kind")
    .eq("paper_id", paperId)
    .in("status", ["pending", "processing"])
    .maybeSingle<QueuedJob>();

  if (existingJobError) {
    throw new Error(existingJobError.message);
  }

  const jobSettings = {
    kind,
    model,
    ...(kind === "analyze" ? { max_attempts: ANALYZE_MAX_ATTEMPTS } : {}),
  };

  if (existingJob) {
    // A waiting job that would only judge the paper again becomes the read
    // that was asked for: reading ends with judging anyway.
    if (
      kind !== "rescore" &&
      existingJob.kind === "rescore" &&
      existingJob.status === "pending"
    ) {
      const now = new Date().toISOString();
      const { data: upgradedJob, error: upgradeError } = await supabase
        .from("paper_processing_jobs")
        .update({
          ...jobSettings,
          attempts: 0,
          completed_steps: [],
          run_after: now,
          last_error: null,
          updated_at: now,
        })
        .eq("id", existingJob.id)
        .eq("status", "pending")
        .select("id, status, kind")
        .maybeSingle<QueuedJob>();

      if (upgradeError) {
        throw new Error(upgradeError.message);
      }

      if (upgradedJob) {
        return upgradedJob;
      }
    }

    return existingJob;
  }

  const { data, error } = await supabase
    .from("paper_processing_jobs")
    .insert({
      paper_id: paperId,
      arxiv_id: arxivId,
      status: "pending",
      ...jobSettings,
    })
    .select("id, status, kind")
    .single<QueuedJob>();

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
  paperStatus?: "pending" | "failed" | "refused" | "completed";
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
    .select("completed_steps, kind, model")
    .eq("id", jobId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return {
    completedSteps: data?.completed_steps ?? [],
    kind: JOB_KINDS.find((kind) => kind === data?.kind) ?? "process",
    model: data?.model ?? null,
  };
}

// Whether the paper already has something to show: a brief, or a summary from
// before briefs existed.
async function paperHasContent(
  supabase: SupabaseServerClient,
  paperId: string,
) {
  const { data } = await supabase
    .from("papers")
    .select("brief, summary_overview")
    .eq("id", paperId)
    .maybeSingle();

  return Boolean(data?.brief || data?.summary_overview);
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

  const { completedSteps, kind, model } = await loadJobProgress(
    supabase,
    job.job_id,
  );
  const readStep = {
    name: STEP_READ,
    run: async () => {
      await readPaper(supabase, job.paper_id, job.arxiv_id, model);
    },
  };
  const scoreStep = {
    name: STEP_SCORE,
    run: () => scorePaper(supabase, job.paper_id),
  };
  const notifyStep = {
    name: STEP_NOTIFY,
    // A card in Telegram. Until a chat is connected, the report email.
    run: async () => {
      let announced = false;

      try {
        announced =
          (await announcePaper(supabase, job.paper_id)) !== "not_connected";
      } catch (error) {
        if (!isTelegramRefusal(error)) {
          throw error;
        }

        // Telegram would refuse this card again, so the paper is reported
        // by email instead of not at all.
        await logSystemAuditEvent(supabase, {
          action: "paper_telegram_card_refused",
          resourceType: "paper",
          resourceId: job.paper_id,
          metadata: {
            source: "queue_runner",
            error: getErrorMessage(error, "Telegram refused the card."),
          },
        });
      }

      if (!announced) {
        await sendPaperReport(supabase, job.paper_id);
      }
    },
  };
  const stepsResult = await runJobSteps({
    completedSteps,
    steps:
      kind === "rescore"
        ? [scoreStep]
        : kind === "analyze"
          ? [readStep, scoreStep]
          : [readStep, scoreStep, notifyStep],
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
      // A paper that was read before keeps what it has when another read of
      // it fails for good. It is shown as read again, with the error noted.
      const keepsContent =
        readFailed && (await paperHasContent(supabase, job.paper_id));

      ownedJob = await settleJob(supabase, job, {
        jobStatus: "failed",
        ...(readFailed
          ? {
              paperStatus: keepsContent
                ? ("completed" as const)
                : stepsResult.error instanceof PaperRefusedError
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
      metadata: {
        ...auditMetadata,
        kind,
        ...(model ? { model } : {}),
        steps: stepsResult.ran,
      },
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
