import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { getPaperProcessingFailureDisposition } from "../lib/jobs/paper-processing-policy.ts";
import { getPublicPaperProcessingResult } from "../lib/jobs/paper-processing-result.ts";
import { ExternalRequestError } from "../lib/external-request.ts";
import {
  classifyPaperProcessingError,
  PermanentPaperProcessingError,
} from "../lib/paper-processing-errors.ts";

test("retryable failures back off only while attempts remain", () => {
  assert.deepEqual(
    getPaperProcessingFailureDisposition({
      attempts: 1,
      maxAttempts: 4,
      retryable: true,
      nowMs: Date.parse("2026-08-02T12:00:00.000Z"),
    }),
    {
      outcome: "retry",
      nextRunAfter: "2026-08-02T12:02:00.000Z",
    },
  );

  assert.deepEqual(
    getPaperProcessingFailureDisposition({
      attempts: 4,
      maxAttempts: 4,
      retryable: true,
    }),
    { outcome: "failed", reason: "attempts_exhausted" },
  );
});

test("permanent failures become terminal without using the remaining budget", () => {
  assert.deepEqual(
    getPaperProcessingFailureDisposition({
      attempts: 1,
      maxAttempts: 4,
      retryable: false,
    }),
    { outcome: "failed", reason: "permanent_error" },
  );

  assert.deepEqual(
    classifyPaperProcessingError(
      new PermanentPaperProcessingError("Gemini is not configured."),
    ),
    { message: "Gemini is not configured.", retryable: false },
  );
  assert.equal(
    classifyPaperProcessingError({ message: "rate limited", status: 429 })
      .retryable,
    true,
  );
  assert.equal(
    classifyPaperProcessingError({ message: "bad request", status: 400 })
      .retryable,
    false,
  );
  assert.deepEqual(
    classifyPaperProcessingError(
      new ExternalRequestError({
        service: "arxiv",
        code: "UPSTREAM_RESPONSE_TOO_LARGE",
        message: "arXiv response exceeded the allowed size.",
        retryable: false,
      }),
    ),
    {
      message: "arXiv response exceeded the allowed size.",
      retryable: false,
    },
  );
  assert.equal(
    classifyPaperProcessingError(
      new ExternalRequestError({
        service: "gemini",
        code: "UPSTREAM_TIMEOUT",
        message: "Gemini request timed out.",
        retryable: true,
      }),
    ).retryable,
    true,
  );
});

test("processing API results do not expose internal failure messages", () => {
  assert.deepEqual(
    getPublicPaperProcessingResult({
      jobId: "job-1",
      paperId: "paper-1",
      arxivId: "2401.00001",
      status: "retry_scheduled",
      error: "relation internal_table does not exist password=secret",
      errorCode: "UPSTREAM_TIMEOUT",
    }),
    {
      jobId: "job-1",
      paperId: "paper-1",
      arxivId: "2401.00001",
      status: "retry_scheduled",
      error: "Paper processing did not complete.",
      errorCode: "UPSTREAM_TIMEOUT",
    },
  );
});

test("database claim atomically recovers stale locks and fences workers", async () => {
  const migration = await readFile(
    "supabase/migrations/20260802131030_queue_terminal_failure_semantics.sql",
    "utf8",
  );

  assert.match(migration, /for update skip locked/i);
  assert.match(migration, /jobs\.attempts < jobs\.max_attempts/i);
  assert.match(migration, /jobs\.locked_at < p_stale_before/i);
  assert.match(migration, /status = 'failed'[\s\S]+attempts >= jobs\.max_attempts/i);
  assert.match(migration, /claim_token = gen_random_uuid\(\)/i);
  assert.match(
    migration,
    /revoke execute[\s\S]+from public, anon, authenticated/i,
  );
});
