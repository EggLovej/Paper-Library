import assert from "node:assert/strict";
import test from "node:test";

import { ExternalRequestError } from "../lib/external-request.ts";
import {
  decideDigestIngest,
  DIGEST_RETRY_WINDOW_MS,
  submitDigestLinks,
} from "../lib/papers/scholar-digest.ts";
import { PermanentPaperProcessingError } from "../lib/paper-processing-errors.ts";
import { redactSensitiveUrl } from "../lib/redact.ts";
import { extractScholarInboxPaperUrls } from "../lib/scholar-email.ts";
import { findArxivUrlInApiBody } from "../lib/scholar-inbox/resolve.ts";

const TOKEN = "0123456789abcdef0123456789abcdef";
const link = (paperId) =>
  `https://www.scholar-inbox.com/login?sha_key=${TOKEN}&date=12-03-2026&paper_id=${paperId}`;

const noArxivVersion = () =>
  new PermanentPaperProcessingError(
    `Scholar Inbox paper page could not be resolved. Final URL: ${link("Tzam2026")}`,
  );
const outage = () =>
  new ExternalRequestError({
    service: "scholar_inbox",
    code: "UPSTREAM_TIMEOUT",
    message: "Scholar Inbox request timed out.",
    retryable: true,
  });

test("one link that cannot be added does not stop the links after it", async () => {
  const submitted = [];
  const outcomes = await submitDigestLinks(
    [link("101"), link("Tzam2026"), link("103")],
    async (url) => {
      submitted.push(url);

      if (url.includes("Tzam2026")) {
        throw noArxivVersion();
      }

      return { status: "accepted", arxivId: "2612.00001" };
    },
  );

  assert.equal(submitted.length, 3);
  assert.deepEqual(
    outcomes.map((outcome) => outcome.status),
    ["accepted", "unresolved", "accepted"],
  );
  assert.equal(outcomes[1].retryable, false);

  const decision = decideDigestIngest(outcomes, {
    firstSeenAtMs: 0,
    nowMs: 1_000,
  });

  // The digest is done: Gmail must stop re-posting it.
  assert.equal(decision.httpStatus, 200);
  assert.equal(decision.messageStatus, "completed");
  assert.equal(decision.papersQueued, 2);
  assert.equal(decision.linksUnresolved, 1);
  assert.match(decision.error, /^1 of 3 links could not be added/);
});

test("the login token never appears in what is stored or returned", async () => {
  const outcomes = await submitDigestLinks(
    [link("101"), link("Tzam2026")],
    async (url) => {
      if (url.includes("Tzam2026")) {
        throw noArxivVersion();
      }

      return { status: "already_exists", arxivId: "2612.00001" };
    },
  );
  const decision = decideDigestIngest(outcomes, {
    firstSeenAtMs: 0,
    nowMs: 1_000,
  });
  const everythingPersisted = JSON.stringify({ outcomes, decision });

  assert.doesNotMatch(everythingPersisted, new RegExp(TOKEN));
  assert.equal(
    outcomes[0].reference,
    "https://www.scholar-inbox.com/login?sha_key=%5BREDACTED%5D&date=12-03-2026&paper_id=101",
  );
  // Redacting an already redacted reference changes nothing.
  assert.equal(
    redactSensitiveUrl(outcomes[0].reference),
    outcomes[0].reference,
  );
});

test("a temporary failure keeps the digest open, but only inside the retry window", async () => {
  const outcomes = await submitDigestLinks(
    [link("101"), link("102")],
    async (url) => {
      if (url.includes("102")) {
        throw outage();
      }

      return { status: "accepted", arxivId: "2612.00001" };
    },
  );

  const early = decideDigestIngest(outcomes, {
    firstSeenAtMs: 0,
    nowMs: DIGEST_RETRY_WINDOW_MS - 1,
  });
  assert.equal(early.httpStatus, 503);
  assert.equal(early.messageStatus, "failed");
  assert.equal(early.papersQueued, 1);

  const late = decideDigestIngest(outcomes, {
    firstSeenAtMs: 0,
    nowMs: DIGEST_RETRY_WINDOW_MS,
  });
  assert.equal(late.httpStatus, 200);
  assert.equal(late.messageStatus, "completed");
  assert.match(late.error, /timed out/);
});

test("links that do not fit the time budget are left for the next re-post", async () => {
  let clock = 0;
  const submitted = [];
  const outcomes = await submitDigestLinks(
    [link("101"), link("102"), link("103")],
    async (url) => {
      submitted.push(url);
      clock += 30_000;
      return { status: "accepted", arxivId: "2612.00001" };
    },
    { deadlineMs: 40_000, now: () => clock },
  );

  assert.equal(submitted.length, 2);
  assert.deepEqual(
    outcomes.map((outcome) => outcome.status),
    ["accepted", "accepted", "unresolved"],
  );
  assert.equal(outcomes[2].retryable, true);
  assert.equal(
    decideDigestIngest(outcomes, { firstSeenAtMs: 0, nowMs: 1 }).httpStatus,
    503,
  );
});

test("an empty digest and a fully ingested digest both complete cleanly", () => {
  const window = { firstSeenAtMs: 0, nowMs: 1 };

  assert.deepEqual(decideDigestIngest([], window), {
    messageStatus: "completed",
    httpStatus: 200,
    papersQueued: 0,
    linksUnresolved: 0,
    error: null,
  });
  assert.equal(
    decideDigestIngest(
      [
        { status: "accepted", reference: "a" },
        { status: "already_exists", reference: "b" },
      ],
      window,
    ).error,
    null,
  );
});

test("digest emails yield one link per paper", () => {
  const body = `
    <a href="${link("101").replaceAll("&", "&amp;")}">Paper one</a>
    <a href="${link("101").replaceAll("&", "&amp;")}">Paper one again</a>
    <a href="${link("102").replaceAll("&", "&amp;")}">Paper two</a>
    <a href="https://www.scholar-inbox.com/login?sha_key=${TOKEN}">Open digest</a>
  `;

  assert.deepEqual(extractScholarInboxPaperUrls(body), [link("101"), link("102")]);
});

test("a paper missing from a digest never borrows another paper's arXiv link", () => {
  const digest = JSON.stringify({
    digest_df: [
      { paper_id: 101, arxiv_id: "2612.00101" },
      { paper_id: 102, url: "https://arxiv.org/abs/2612.00102" },
    ],
  });

  assert.equal(
    findArxivUrlInApiBody(digest, "102", "digest"),
    "https://arxiv.org/abs/2612.00102",
  );
  assert.equal(findArxivUrlInApiBody(digest, "999", "digest"), null);

  // A single-paper response may be searched as a whole.
  const paperDetail = JSON.stringify({
    paper: { title: "x", html_link: "https://arxiv.org/abs/2612.00777" },
  });
  assert.equal(
    findArxivUrlInApiBody(paperDetail, "Some2026Paper", "paper_detail"),
    "https://arxiv.org/abs/2612.00777",
  );
});
