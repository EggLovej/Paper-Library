import assert from "node:assert/strict";
import test from "node:test";

import {
  ExternalRequestError,
  externalStatusError,
  fetchExternalResource,
  runExternalOperation,
} from "../lib/external-request.ts";

function assertExternalError(code, retryable) {
  return (error) => {
    assert.ok(error instanceof ExternalRequestError);
    assert.equal(error.code, code);
    assert.equal(error.retryable, retryable);
    return true;
  };
}

test("external operations time out deterministically and abort their work", async () => {
  let observedSignal;

  await assert.rejects(
    () =>
      runExternalOperation(
        "gemini",
        { timeoutMs: 5 },
        (signal) => {
          observedSignal = signal;
          return new Promise(() => {});
        },
      ),
    assertExternalError("UPSTREAM_TIMEOUT", true),
  );

  assert.equal(observedSignal.aborted, true);
});

test("external operations propagate caller cancellation", async () => {
  const controller = new AbortController();
  const operation = runExternalOperation(
    "scholar_inbox",
    { timeoutMs: 1_000, signal: controller.signal },
    () => new Promise(() => {}),
  );

  controller.abort();

  await assert.rejects(
    () => operation,
    assertExternalError("UPSTREAM_CANCELLED", true),
  );
});

test("declared and streamed response sizes are bounded before buffering", async () => {
  await assert.rejects(
    () =>
      fetchExternalResource(
        "https://example.test/declared-large",
        {},
        {
          service: "arxiv",
          timeoutMs: 1_000,
          maxBytes: 4,
          fetchImpl: async () =>
            new Response("", {
              headers: {
                "Content-Length": "5",
                "Content-Type": "application/pdf",
              },
            }),
          allowedContentTypes: ["application/pdf"],
        },
      ),
    assertExternalError("UPSTREAM_RESPONSE_TOO_LARGE", false),
  );

  let cancelled = false;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2, 3]));
      controller.enqueue(new Uint8Array([4, 5, 6]));
    },
    cancel() {
      cancelled = true;
    },
  });

  await assert.rejects(
    () =>
      fetchExternalResource(
        "https://example.test/streamed-large",
        {},
        {
          service: "arxiv",
          timeoutMs: 1_000,
          maxBytes: 5,
          fetchImpl: async () =>
            new Response(body, {
              headers: { "Content-Type": "application/pdf" },
            }),
          allowedContentTypes: ["application/pdf"],
        },
      ),
    assertExternalError("UPSTREAM_RESPONSE_TOO_LARGE", false),
  );

  assert.equal(cancelled, true);
});

test("PDF responses require an allowed content type", async () => {
  await assert.rejects(
    () =>
      fetchExternalResource(
        "https://example.test/not-a-pdf",
        {},
        {
          service: "arxiv",
          timeoutMs: 1_000,
          maxBytes: 100,
          fetchImpl: async () =>
            new Response("<html>not a PDF</html>", {
              headers: { "Content-Type": "text/html" },
            }),
          allowedContentTypes: ["application/pdf"],
        },
      ),
    assertExternalError("UPSTREAM_INVALID_CONTENT_TYPE", false),
  );
});

test("upstream HTTP classes have stable retryability", () => {
  assert.equal(externalStatusError("gemini", 400).retryable, false);
  assert.equal(externalStatusError("gemini", 429).retryable, true);
  assert.equal(externalStatusError("gemini", 503).retryable, true);
  assert.equal(externalStatusError("gemini", 400).code, "UPSTREAM_CLIENT_ERROR");
  assert.equal(externalStatusError("gemini", 503).code, "UPSTREAM_SERVER_ERROR");
});
