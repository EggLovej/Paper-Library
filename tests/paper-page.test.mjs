import assert from "node:assert/strict";
import test from "node:test";

import { isArxivId } from "../lib/arxiv.ts";
import { describeQueue, formatAgo } from "../lib/health/describe.ts";
import {
  projectIdeaText,
  toBriefView,
  toEarlierSummary,
  toRelevanceView,
} from "../lib/paper/brief-view.ts";
import {
  splitProjectText,
  splitReadingList,
  toReadingPaper,
} from "../lib/reading/list.ts";

test("only an arXiv id as the library keeps it names a paper", () => {
  assert.equal(isArxivId("2412.07947"), true);
  assert.equal(isArxivId("0704.0001"), true);
  // A version, an old-style id, an address or a path is not one.
  assert.equal(isArxivId("2412.07947v2"), false);
  assert.equal(isArxivId("hep-th/9901001"), false);
  assert.equal(isArxivId("https://arxiv.org/abs/2412.07947"), false);
  assert.equal(isArxivId("../login"), false);
  assert.equal(isArxivId(""), false);
});

test("a brief is read field by field", () => {
  const brief = toBriefView({
    tldr: "  Adapters match full fine-tuning.  ",
    tldr_plain: "Small changes are enough.",
    novelty: "Unlike prefix tuning, it adds no latency.",
    claims: [
      { claim: "Low rank is enough.", evidence: "87.2 against 87.4.", where: "Table 2" },
      { claim: "It adds no latency.", evidence: " ", where: "" },
      { evidence: "A claim without its sentence is left out." },
      "not a claim",
    ],
    method: "Freeze the weights and train two small matrices.",
    caveats: ["Only tested on GLUE.", "  ", 7, " Rank is hand-picked. "],
    reading_guide: "Read section 4.",
    projects: [
      { title: "Rank search", idea: "Pick the rank per layer.", gain: "Fewer weights", cost: "A week" },
      { idea: "A project without a name is left out." },
    ],
    links: [
      { kind: "code", url: "https://github.com/example/lora" },
      { url: "http://example.org/data" },
      { kind: "code", url: "javascript:alert(1)" },
      { kind: "code", url: "github.com/no-scheme" },
    ],
  });

  assert.equal(brief.tldr, "Adapters match full fine-tuning.");
  assert.equal(brief.tldrPlain, "Small changes are enough.");
  assert.equal(brief.noveltyPlain, null);
  assert.deepEqual(brief.claims, [
    { claim: "Low rank is enough.", evidence: "87.2 against 87.4.", where: "Table 2" },
    { claim: "It adds no latency.", evidence: null, where: null },
  ]);
  assert.deepEqual(brief.caveats, ["Only tested on GLUE.", "Rank is hand-picked."]);
  assert.equal(brief.readingGuide, "Read section 4.");
  assert.deepEqual(brief.projects, [
    {
      title: "Rank search",
      idea: "Pick the rank per layer.",
      gain: "Fewer weights",
      cost: "A week",
      plain: null,
    },
  ]);
  // Only a web address becomes a link on the page.
  assert.deepEqual(brief.links, [
    { kind: "code", url: "https://github.com/example/lora" },
    { kind: "other", url: "http://example.org/data" },
  ]);
});

test("a brief that is missing or malformed shows nothing", () => {
  for (const stored of [null, undefined, "a text", 4, [], { claims: "none" }]) {
    assert.deepEqual(toBriefView(stored), {
      tldr: null,
      tldrPlain: null,
      novelty: null,
      noveltyPlain: null,
      claims: [],
      method: null,
      caveats: [],
      readingGuide: null,
      projects: [],
      links: [],
    });
  }
});

test("a project is saved under its name and what to do", () => {
  const project = {
    title: "Rank search",
    idea: "Pick the rank per layer.",
    gain: null,
    cost: null,
    plain: null,
  };

  assert.equal(projectIdeaText(project), "Rank search: Pick the rank per layer.");
  assert.equal(projectIdeaText({ ...project, idea: null }), "Rank search");
  // What was saved splits back into its two parts.
  assert.deepEqual(splitProjectText(projectIdeaText(project)), {
    title: "Rank search",
    idea: "Pick the rank per layer.",
  });
  assert.deepEqual(splitProjectText("Rank search"), {
    title: "Rank search",
    idea: null,
  });
  // A long sentence with a colon far in is not a name and an idea.
  const sentence = `${"word ".repeat(30)}: and then more`;
  assert.deepEqual(splitProjectText(sentence), { title: sentence, idea: null });
});

test("the summary from before briefs is read from its columns", () => {
  assert.deepEqual(
    toEarlierSummary({
      summary_overview: "What it is.",
      summary_overview_easy: "In plain words.",
      summary_contributions: "",
      summary_prior_work_delta: "What changed.",
    }),
    {
      overview: { technical: "What it is.", plain: "In plain words." },
      contributions: { technical: null, plain: null },
      priorWork: { technical: "What changed.", plain: null },
    },
  );
});

test("why a paper matters is read without trusting its shape", () => {
  assert.equal(toRelevanceView(null), null);
  assert.equal(toRelevanceView("read"), null);
  assert.deepEqual(
    toRelevanceView({
      label: "read",
      reason: "It matches your work on adapters.",
      related: [
        { arxiv_id: "2106.09685", note: "The method this builds on." },
        { arxiv_id: "2305.14314" },
        { note: "No paper named." },
      ],
    }),
    {
      reason: "It matches your work on adapters.",
      reasonPlain: null,
      related: [
        { arxivId: "2106.09685", note: "The method this builds on." },
        { arxivId: "2305.14314", note: null },
      ],
    },
  );
});

function readingRow(overrides = {}) {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    arxiv_id: "2612.00001",
    title: "Low-Rank Adapters at Scale",
    authors: ["Ada Lovelace", "Alan Turing"],
    verdict_at: "2026-12-20T09:00:00+00:00",
    read_at: null,
    tldr: " Adapters match full fine-tuning. ",
    ...overrides,
  };
}

test("a saved paper as the reading list shows it", () => {
  assert.deepEqual(toReadingPaper(readingRow()), {
    id: "00000000-0000-4000-8000-000000000001",
    arxivId: "2612.00001",
    title: "Low-Rank Adapters at Scale",
    authors: "Ada Lovelace, Alan Turing",
    tldr: "Adapters match full fine-tuning.",
    savedAt: "2026-12-20T09:00:00+00:00",
    readAt: null,
    pdfUrl: "https://arxiv.org/pdf/2612.00001",
  });

  const bare = toReadingPaper(
    readingRow({ title: " ", authors: null, tldr: null, verdict_at: null }),
  );

  assert.equal(bare.title, "arXiv 2612.00001");
  assert.equal(bare.authors, null);
  assert.equal(bare.tldr, null);
});

test("unread papers come first, the latest saved on top", () => {
  const papers = [
    readingRow({ arxiv_id: "2612.00001", verdict_at: "2026-12-10T09:00:00+00:00" }),
    readingRow({ arxiv_id: "2612.00002", verdict_at: "2026-12-20T09:00:00+00:00" }),
    readingRow({
      arxiv_id: "2612.00003",
      verdict_at: "2026-12-25T09:00:00+00:00",
      read_at: "2026-12-26T09:00:00+00:00",
    }),
    readingRow({
      arxiv_id: "2612.00004",
      verdict_at: "2026-11-01T09:00:00+00:00",
      read_at: "2026-12-27T09:00:00+00:00",
    }),
    readingRow({ arxiv_id: "2612.00005", verdict_at: null }),
  ].map(toReadingPaper);
  const { unread, read } = splitReadingList(papers);

  assert.deepEqual(
    unread.map((paper) => paper.arxivId),
    ["2612.00002", "2612.00001", "2612.00005"],
  );
  // The one read last is the first of the read ones.
  assert.deepEqual(
    read.map((paper) => paper.arxivId),
    ["2612.00004", "2612.00003"],
  );
});

test("how long ago something happened", () => {
  const now = new Date("2026-12-28T12:00:00Z");

  assert.equal(formatAgo("2026-12-28T11:59:40Z", now), "just now");
  assert.equal(formatAgo("2026-12-28T11:59:00Z", now), "1 minute ago");
  assert.equal(formatAgo("2026-12-28T11:15:00Z", now), "45 minutes ago");
  assert.equal(formatAgo("2026-12-28T11:00:00Z", now), "1 hour ago");
  assert.equal(formatAgo("2026-12-27T13:00:00Z", now), "23 hours ago");
  assert.equal(formatAgo("2026-12-27T12:00:00Z", now), "1 day ago");
  assert.equal(formatAgo("2026-12-01T12:00:00Z", now), "27 days ago");
  // A clock that runs ahead, or a time that is not one.
  assert.equal(formatAgo("2026-12-28T12:05:00Z", now), "just now");
  assert.equal(formatAgo("not a time", now), "just now");
});

test("what waits in the queue, in a sentence", () => {
  assert.equal(describeQueue(0, 0), "Nothing is waiting in the queue.");
  assert.equal(describeQueue(1, 0), "1 paper is waiting in the queue.");
  assert.equal(describeQueue(3, 0), "3 papers are waiting in the queue.");
  assert.equal(describeQueue(0, 1), "1 is being worked on right now.");
  assert.equal(
    describeQueue(2, 2),
    "2 papers are waiting in the queue, and 2 are being worked on right now.",
  );
});
