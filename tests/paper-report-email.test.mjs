import assert from "node:assert/strict";
import test from "node:test";

import {
  ReportEmailDeliveryError,
  renderPaperReportEmailHtml,
  renderPaperReportEmailText,
  sendPaperReportEmail,
} from "../lib/email/paper-report.ts";

const report = {
  paperId: "paper-1",
  arxivId: "2608.00001",
  pdfUrl: "https://arxiv.org/pdf/2608.00001",
  title: "A useful paper",
  authors: ["Ada Author"],
  abstract: "The abstract.",
  overview: "The overview.",
  contributions: "The contributions.",
  priorWorkDelta: "The prior-work delta.",
  projectIdeas: ["Build the idea."],
  model: "Gemini",
};

test("paper report email is responsive and names both destinations", () => {
  const previousAppBaseUrl = process.env.APP_BASE_URL;
  const previousActionSecret = process.env.EMAIL_ACTION_SECRET;
  process.env.APP_BASE_URL = "https://sieve.example";
  process.env.EMAIL_ACTION_SECRET = "test-email-action-secret";

  try {
    const html = renderPaperReportEmailHtml(report);
    const text = renderPaperReportEmailText(report);

    assert.match(html, /name="viewport"/);
    assert.match(html, /@media only screen and \(max-width: 600px\)/);
    assert.match(html, /Open paper in ArXiv Sieve/);
    assert.match(html, /https:\/\/sieve\.example\/\?paper=paper-1/);
    assert.match(html, /Open PDF on arXiv/);
    assert.match(text, /Open paper in ArXiv Sieve: https:\/\/sieve\.example\/\?paper=paper-1/);
    assert.match(text, /Open PDF on arXiv: https:\/\/arxiv\.org\/pdf\/2608\.00001/);
  } finally {
    if (previousAppBaseUrl === undefined) {
      delete process.env.APP_BASE_URL;
    } else {
      process.env.APP_BASE_URL = previousAppBaseUrl;
    }

    if (previousActionSecret === undefined) {
      delete process.env.EMAIL_ACTION_SECRET;
    } else {
      process.env.EMAIL_ACTION_SECRET = previousActionSecret;
    }
  }
});

test("report delivery forwards its durable idempotency key to Resend", async () => {
  const previous = {
    apiKey: process.env.RESEND_API_KEY,
    from: process.env.REPORT_EMAIL_FROM,
    to: process.env.REPORT_EMAIL_TO,
    actionSecret: process.env.EMAIL_ACTION_SECRET,
    fetch: globalThis.fetch,
  };
  let capturedHeaders;

  process.env.RESEND_API_KEY = "test-api-key";
  process.env.REPORT_EMAIL_FROM = "reports@example.test";
  process.env.REPORT_EMAIL_TO = "reader@example.test";
  process.env.EMAIL_ACTION_SECRET = "test-email-action-secret";
  globalThis.fetch = async (_url, init) => {
    capturedHeaders = init.headers;
    return Response.json({ id: "email-42" });
  };

  try {
    const result = await sendPaperReportEmail(report, {
      idempotencyKey: "paper-report/job-42",
    });

    assert.deepEqual(result, { status: "sent", id: "email-42" });
    assert.equal(capturedHeaders["Idempotency-Key"], "paper-report/job-42");
  } finally {
    globalThis.fetch = previous.fetch;

    for (const [name, value] of [
      ["RESEND_API_KEY", previous.apiKey],
      ["REPORT_EMAIL_FROM", previous.from],
      ["REPORT_EMAIL_TO", previous.to],
      ["EMAIL_ACTION_SECRET", previous.actionSecret],
    ]) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  }
});

test("network failures are marked as delivery-unknown", async () => {
  const previous = {
    apiKey: process.env.RESEND_API_KEY,
    from: process.env.REPORT_EMAIL_FROM,
    to: process.env.REPORT_EMAIL_TO,
    actionSecret: process.env.EMAIL_ACTION_SECRET,
    fetch: globalThis.fetch,
  };

  process.env.RESEND_API_KEY = "test-api-key";
  process.env.REPORT_EMAIL_FROM = "reports@example.test";
  process.env.REPORT_EMAIL_TO = "reader@example.test";
  process.env.EMAIL_ACTION_SECRET = "test-email-action-secret";
  globalThis.fetch = async () => {
    throw new TypeError("connection reset");
  };

  try {
    await assert.rejects(
      () => sendPaperReportEmail(report),
      (error) =>
        error instanceof ReportEmailDeliveryError &&
        error.deliveryUnknown === true &&
        error.code === "UPSTREAM_NETWORK_ERROR" &&
        !error.message.includes("connection reset"),
    );
  } finally {
    globalThis.fetch = previous.fetch;

    for (const [name, value] of [
      ["RESEND_API_KEY", previous.apiKey],
      ["REPORT_EMAIL_FROM", previous.from],
      ["REPORT_EMAIL_TO", previous.to],
      ["EMAIL_ACTION_SECRET", previous.actionSecret],
    ]) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  }
});

test("Resend requests time out with delivery marked unknown", async () => {
  const previous = {
    apiKey: process.env.RESEND_API_KEY,
    from: process.env.REPORT_EMAIL_FROM,
    to: process.env.REPORT_EMAIL_TO,
    actionSecret: process.env.EMAIL_ACTION_SECRET,
    fetch: globalThis.fetch,
  };

  process.env.RESEND_API_KEY = "test-api-key";
  process.env.REPORT_EMAIL_FROM = "reports@example.test";
  process.env.REPORT_EMAIL_TO = "reader@example.test";
  process.env.EMAIL_ACTION_SECRET = "test-email-action-secret";
  globalThis.fetch = async () => new Promise(() => {});

  try {
    await assert.rejects(
      () => sendPaperReportEmail(report, { timeoutMs: 5 }),
      (error) =>
        error instanceof ReportEmailDeliveryError &&
        error.deliveryUnknown === true &&
        error.retryable === true &&
        error.code === "UPSTREAM_TIMEOUT",
    );
  } finally {
    globalThis.fetch = previous.fetch;

    for (const [name, value] of [
      ["RESEND_API_KEY", previous.apiKey],
      ["REPORT_EMAIL_FROM", previous.from],
      ["REPORT_EMAIL_TO", previous.to],
      ["EMAIL_ACTION_SECRET", previous.actionSecret],
    ]) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  }
});
