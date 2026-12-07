import assert from "node:assert/strict";
import test from "node:test";

import { getPaperProcessingFailureDisposition } from "../lib/jobs/paper-processing-policy.ts";
import { ExternalRequestError } from "../lib/external-request.ts";
import {
  classifyPaperProcessingError,
  PermanentPaperProcessingError,
  RetryablePaperProcessingError,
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

test("the attempt budget ends in a terminal failure, never an endless retry", () => {
  const outcomes = [1, 2, 3, 4].map(
    (attempts) =>
      getPaperProcessingFailureDisposition({
        attempts,
        maxAttempts: 4,
        retryable: true,
        nowMs: 0,
      }).outcome,
  );

  assert.deepEqual(outcomes, ["retry", "retry", "retry", "failed"]);
  assert.equal(
    classifyPaperProcessingError(
      new RetryablePaperProcessingError("arXiv did not return a PDF yet."),
    ).retryable,
    true,
  );
  // A missing arXiv paper is reported as HTTP 404 and is not worth retrying.
  assert.equal(
    classifyPaperProcessingError(
      new ExternalRequestError({
        service: "arxiv",
        code: "UPSTREAM_CLIENT_ERROR",
        message: "arXiv rejected the request (HTTP 404).",
        retryable: false,
        status: 404,
      }),
    ).retryable,
    false,
  );
});
