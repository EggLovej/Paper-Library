import assert from "node:assert/strict";
import test from "node:test";

import {
  ExternalRequestError,
  externalStatusError,
  fetchExternalResource,
  runExternalOperation,
} from "../lib/external-request.ts";
import { findScholarInboxPaperObjectById } from "../lib/scholar-inbox.ts";
import { getSafeApiError } from "../lib/api/responses.ts";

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

test("Scholar Inbox traversal is bounded by depth and visited nodes", () => {
  const nested = { value: { value: { paper_id: "42" } } };

  assert.equal(
    findScholarInboxPaperObjectById(nested, "42", {
      maxDepth: 3,
      maxNodes: 10,
    })?.paper_id,
    "42",
  );
  assert.throws(
    () =>
      findScholarInboxPaperObjectById(nested, "missing", {
        maxDepth: 1,
        maxNodes: 10,
      }),
    assertExternalError("UPSTREAM_RESPONSE_TOO_LARGE", false),
  );
  assert.throws(
    () =>
      findScholarInboxPaperObjectById(
        [{ value: 1 }, { value: 2 }, { value: 3 }],
        "missing",
        { maxDepth: 3, maxNodes: 3 },
      ),
    assertExternalError("UPSTREAM_RESPONSE_TOO_LARGE", false),
  );
});

test("public API errors expose stable codes while logs retain redacted diagnostics", () => {
  const originalConsoleError = console.error;
  const diagnostics = [];
  console.error = (...items) => diagnostics.push(items);

  try {
    const external = getSafeApiError(
      new ExternalRequestError({
        service: "scholar_inbox",
        code: "UPSTREAM_TIMEOUT",
        message: "Scholar Inbox request timed out.",
        retryable: true,
      }),
      {
        context: "submit paper",
        fallbackCode: "PAPER_SUBMISSION_FAILED",
        fallbackMessage: "The paper could not be submitted.",
      },
    );
    const database = getSafeApiError(
      new Error("password=super-secret relation papers does not exist"),
      {
        context: "load papers",
        fallbackCode: "PAPERS_LOAD_FAILED",
        fallbackMessage: "The papers could not be loaded.",
      },
    );

    assert.deepEqual(external, {
      body: {
        error: "An upstream service timed out. Please try again.",
        code: "UPSTREAM_TIMEOUT",
      },
      status: 504,
    });
    assert.deepEqual(database, {
      body: {
        error: "The papers could not be loaded.",
        code: "PAPERS_LOAD_FAILED",
      },
      status: 500,
    });
    assert.doesNotMatch(JSON.stringify(database.body), /super-secret|relation/i);
    assert.match(JSON.stringify(diagnostics), /password=\[REDACTED\]/);
    assert.doesNotMatch(JSON.stringify(diagnostics), /super-secret/);
  } finally {
    console.error = originalConsoleError;
  }
});
