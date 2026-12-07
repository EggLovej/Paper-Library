// The parts of the worker that hold its rules and nothing else: which steps
// of a job still have to run, and how many jobs fit into one invocation. They
// take everything they touch as an argument, so the tests can run them without
// a database, a model or a mail service.

// The longest a single job may take from claim to settled: the PDF download,
// the model call and the report, plus the database writes around them.
export const WORST_CASE_JOB_MS = 230_000;

export type JobStep = {
  name: string;
  run(): Promise<void>;
};

export type JobStepsResult =
  | { status: "completed"; ran: string[] }
  | { status: "failed"; step: string; error: unknown; ran: string[] }
  | { status: "lease_lost"; step: string; ran: string[] };

type RunJobStepsOptions = {
  steps: JobStep[];
  // Steps an earlier attempt of the same job already finished.
  completedSteps: readonly string[];
  // Records that a step finished. Answers false when the job no longer
  // belongs to this worker, which ends the run.
  recordStepCompleted(step: string, allCompleted: string[]): Promise<boolean>;
};

// Runs the steps of one job in order and skips the ones an earlier attempt
// finished. The first failing step ends the run; the steps before it stay
// recorded, so the next attempt starts at the step that failed.
export async function runJobSteps({
  steps,
  completedSteps,
  recordStepCompleted,
}: RunJobStepsOptions): Promise<JobStepsResult> {
  const completed = [...completedSteps];
  const ran: string[] = [];

  for (const step of steps) {
    if (completed.includes(step.name)) {
      continue;
    }

    try {
      await step.run();
    } catch (error) {
      return { status: "failed", step: step.name, error, ran };
    }

    completed.push(step.name);
    ran.push(step.name);

    if (!(await recordStepCompleted(step.name, [...completed]))) {
      return { status: "lease_lost", step: step.name, ran };
    }
  }

  return { status: "completed", ran };
}

type RunWorkerLoopOptions<Result> = {
  // Claims the next due job and processes it; null when none is due.
  processNextJob(): Promise<Result | null>;
  // When the platform ends this invocation.
  deadlineMs: number;
  worstCaseJobMs?: number;
  now?: () => number;
};

// Takes one job after another, but starts a job only while a worst-case job
// would still finish before the invocation is cut off. A job that is never
// started stays in the queue untouched; one that is cut off costs an attempt.
export async function runWorkerLoop<Result>({
  processNextJob,
  deadlineMs,
  worstCaseJobMs = WORST_CASE_JOB_MS,
  now = Date.now,
}: RunWorkerLoopOptions<Result>) {
  const results: Result[] = [];

  while (now() + worstCaseJobMs <= deadlineMs) {
    const result = await processNextJob();

    if (result === null) {
      break;
    }

    results.push(result);
  }

  return results;
}
