import assert from "node:assert/strict";
import test from "node:test";

import { runJobSteps, runWorkerLoop } from "../lib/jobs/worker.ts";

// A job with a read and a notify step that counts how often each one runs and
// keeps the recorded steps the way the job row would.
function createJob({ failNotifyTimes = 0, failRead = false } = {}) {
  const calls = { read: 0, notify: 0 };
  let recorded = [];
  let notifyFailuresLeft = failNotifyTimes;

  return {
    calls,
    get recorded() {
      return recorded;
    },
    attempt({ ownsJob = true } = {}) {
      return runJobSteps({
        completedSteps: recorded,
        steps: [
          {
            name: "read",
            async run() {
              calls.read += 1;

              if (failRead) {
                throw new Error("model unavailable");
              }
            },
          },
          {
            name: "notify",
            async run() {
              calls.notify += 1;

              if (notifyFailuresLeft > 0) {
                notifyFailuresLeft -= 1;
                throw new Error("mail service unavailable");
              }
            },
          },
        ],
        async recordStepCompleted(_step, allCompleted) {
          if (!ownsJob) {
            return false;
          }

          recorded = allCompleted;
          return true;
        },
      });
    },
  };
}

test("a job runs its steps in order and records each one", async () => {
  const job = createJob();
  const result = await job.attempt();

  assert.deepEqual(result, { status: "completed", ran: ["read", "notify"] });
  assert.deepEqual(job.recorded, ["read", "notify"]);
  assert.deepEqual(job.calls, { read: 1, notify: 1 });
});

test("a failed report never causes a second read of the paper", async () => {
  const job = createJob({ failNotifyTimes: 2 });

  const first = await job.attempt();
  assert.equal(first.status, "failed");
  assert.equal(first.step, "notify");
  assert.match(first.error.message, /mail service unavailable/);
  assert.deepEqual(job.recorded, ["read"]);

  const second = await job.attempt();
  assert.equal(second.status, "failed");
  assert.equal(second.step, "notify");

  const third = await job.attempt();
  assert.deepEqual(third, { status: "completed", ran: ["notify"] });

  assert.deepEqual(job.calls, { read: 1, notify: 3 });
  assert.deepEqual(job.recorded, ["read", "notify"]);
});

test("a failed read ends the attempt before the report", async () => {
  const job = createJob({ failRead: true });
  const result = await job.attempt();

  assert.equal(result.status, "failed");
  assert.equal(result.step, "read");
  assert.deepEqual(result.ran, []);
  assert.deepEqual(job.calls, { read: 1, notify: 0 });
  assert.deepEqual(job.recorded, []);
});

test("a worker that lost its job stops before the next step", async () => {
  const job = createJob();
  const result = await job.attempt({ ownsJob: false });

  assert.deepEqual(result, {
    status: "lease_lost",
    step: "read",
    ran: ["read"],
  });
  assert.equal(job.calls.notify, 0);
});

test("a job with every step finished has nothing left to run", async () => {
  const job = createJob();
  await job.attempt();
  const again = await job.attempt();

  assert.deepEqual(again, { status: "completed", ran: [] });
  assert.deepEqual(job.calls, { read: 1, notify: 1 });
});

// A queue of jobs that each take a fixed time on a clock the test controls.
function createQueue({ jobs, jobMs }) {
  let nowMs = 0;
  let remaining = jobs;
  const startedAt = [];

  return {
    startedAt,
    now: () => nowMs,
    async processNextJob() {
      if (remaining === 0) {
        return null;
      }

      remaining -= 1;
      startedAt.push(nowMs);
      nowMs += jobMs;

      return `job-${startedAt.length}`;
    },
  };
}

test("the worker starts a job only while a worst-case job still fits", async () => {
  const queue = createQueue({ jobs: 10, jobMs: 40_000 });
  const results = await runWorkerLoop({
    processNextJob: queue.processNextJob,
    deadlineMs: 290_000,
    worstCaseJobMs: 230_000,
    now: queue.now,
  });

  // Starts at 0 s and 40 s; at 80 s a 230 s job would run past 290 s.
  assert.deepEqual(queue.startedAt, [0, 40_000]);
  assert.deepEqual(results, ["job-1", "job-2"]);
});

test("the worker stops as soon as the queue is empty", async () => {
  const queue = createQueue({ jobs: 1, jobMs: 5_000 });
  const results = await runWorkerLoop({
    processNextJob: queue.processNextJob,
    deadlineMs: 290_000,
    worstCaseJobMs: 230_000,
    now: queue.now,
  });

  assert.deepEqual(results, ["job-1"]);
});

test("the worker leaves the queue alone when no job fits any more", async () => {
  const queue = createQueue({ jobs: 3, jobMs: 5_000 });
  const results = await runWorkerLoop({
    processNextJob: queue.processNextJob,
    deadlineMs: 200_000,
    worstCaseJobMs: 230_000,
    now: queue.now,
  });

  assert.deepEqual(results, []);
  assert.deepEqual(queue.startedAt, []);
});
