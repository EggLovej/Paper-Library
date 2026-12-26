import assert from "node:assert/strict";
import test from "node:test";

import { safeNextPath } from "../lib/auth/next-path.ts";
import {
  formatAuthors,
  toPaperDetails,
  toTriageCard,
} from "../lib/triage/cards.ts";
import {
  decide,
  forget,
  lastDecision,
  move,
  progress,
  restore,
  startDeck,
} from "../lib/triage/deck.ts";

const BRIEF = {
  tldr: "A small adapter matches full fine-tuning on GLUE at 0.1% of the weights.",
  tldr_plain: "You can teach a big model a new task by changing very little of it.",
  claims: [
    {
      claim: "Low-rank updates are enough.",
      evidence: "87.2 against 87.4 average GLUE for full fine-tuning.",
      where: "Table 2, p. 6",
    },
    { claim: "It adds no latency.", evidence: "  ", where: "" },
    { evidence: "A claim without its sentence is left out." },
  ],
  method: "Freeze the weights and train two small matrices per layer.",
  caveats: ["Only tested on English benchmarks.", "", 7, "  No ablation of the rank.  "],
  novelty: "Unlike adapters, the update can be merged into the weights.",
  reading_guide: "Section 4 and Table 2.",
  links: [
    { kind: "code", url: "https://github.com/example/lora" },
    { kind: "project", url: "javascript:alert(1)" },
    { url: "http://example.org/data" },
    { kind: "data" },
  ],
};

const ROW = {
  id: "11111111-1111-4111-8111-111111111111",
  arxiv_id: "2106.09685",
  title: "  LoRA: Low-Rank Adaptation  ",
  authors: ["Edward Hu", "Yelong Shen", " ", "Phillip Wallis", "Zeyuan Allen-Zhu", "Yuanzhi Li"],
  relevance_label: "read",
  relevance_score: 5,
  relevance: { label: "read", score: 5, reason: "You follow parameter-efficient tuning." },
  brief: BRIEF,
};

test("a card shows what a decision needs and nothing else", () => {
  assert.deepEqual(toTriageCard(ROW), {
    id: ROW.id,
    arxivId: "2106.09685",
    title: "LoRA: Low-Rank Adaptation",
    authors: "Edward Hu, Yelong Shen, Phillip Wallis and 2 more",
    label: "read",
    score: 5,
    why: "You follow parameter-efficient tuning.",
    tldr: BRIEF.tldr,
    evidence: {
      text: "87.2 against 87.4 average GLUE for full fine-tuning.",
      where: "Table 2, p. 6",
    },
    caveat: "Only tested on English benchmarks.",
    pdfUrl: "https://arxiv.org/pdf/2106.09685",
  });
});

test("a card survives a paper with little or odd data", () => {
  const bare = toTriageCard({
    id: ROW.id,
    arxiv_id: "2401.00001",
    title: null,
    authors: null,
    relevance_label: "urgent",
    relevance_score: 9,
    relevance: null,
    brief: "not an object",
  });

  assert.equal(bare.title, "arXiv 2401.00001");
  assert.equal(bare.authors, null);
  assert.equal(bare.label, null);
  assert.equal(bare.score, null);
  assert.equal(bare.why, null);
  assert.equal(bare.tldr, null);
  assert.equal(bare.evidence, null);
  assert.equal(bare.caveat, null);

  // A brief from before claims carried evidence, and a caveat that is no text.
  const older = toTriageCard({
    ...ROW,
    brief: { tldr: "Short.", claims: [{ claim: "Only a claim." }], caveats: [42] },
  });

  assert.equal(older.tldr, "Short.");
  assert.equal(older.evidence, null);
  assert.equal(older.caveat, null);
});

test("long author lists are cut short", () => {
  assert.equal(formatAuthors(null), null);
  assert.equal(formatAuthors([" ", ""]), null);
  assert.equal(formatAuthors(["A"]), "A");
  assert.equal(formatAuthors(["A", "B", "C"]), "A, B, C");
  assert.equal(formatAuthors(["A", "B", "C", "D"]), "A, B, C and 1 more");
});

test("the details keep the brief's order and drop what is not usable", () => {
  const details = toPaperDetails("2106.09685", BRIEF);

  assert.equal(details.plain, BRIEF.tldr_plain);
  assert.deepEqual(details.claims, [
    {
      claim: "Low-rank updates are enough.",
      evidence: "87.2 against 87.4 average GLUE for full fine-tuning.",
      where: "Table 2, p. 6",
    },
    { claim: "It adds no latency.", evidence: null, where: null },
  ]);
  assert.deepEqual(details.caveats, [
    "Only tested on English benchmarks.",
    "No ablation of the rank.",
  ]);
  assert.equal(details.method, BRIEF.method);
  assert.equal(details.novelty, BRIEF.novelty);
  assert.equal(details.readingGuide, BRIEF.reading_guide);
  // Only web addresses become links: a script address never reaches the page.
  assert.deepEqual(details.links, [
    { kind: "code", url: "https://github.com/example/lora" },
    { kind: "other", url: "http://example.org/data" },
  ]);
  assert.equal(details.abstractUrl, "https://arxiv.org/abs/2106.09685");

  assert.deepEqual(toPaperDetails("2401.00001", null), {
    plain: null,
    claims: [],
    method: null,
    caveats: [],
    novelty: null,
    readingGuide: null,
    links: [],
    abstractUrl: "https://arxiv.org/abs/2401.00001",
  });
});

test("five papers are triaged one after the other", () => {
  let deck = startDeck(["a", "b", "c", "d", "e"]);

  assert.deepEqual(progress(deck), { done: 0, total: 5, position: 1 });

  for (const [action, shownNext] of [
    ["save", "b"],
    ["skip", "c"],
    ["later", "d"],
    ["skip", "e"],
    ["save", null],
  ]) {
    deck = decide(deck, action);
    assert.equal(deck.current, shownNext);
  }

  assert.deepEqual(deck.waiting, []);
  assert.deepEqual(
    deck.decided.map((entry) => `${entry.id}:${entry.action}`),
    ["a:save", "b:skip", "c:later", "d:skip", "e:save"],
  );
  assert.deepEqual(progress(deck), { done: 5, total: 5, position: 5 });

  // Nothing is left to decide, so another press changes nothing.
  assert.equal(decide(deck, "save"), deck);
});

test("undo puts the last paper back where it stood and shows it", () => {
  let deck = startDeck(["a", "b", "c", "d"]);

  deck = move(deck, 1);
  deck = move(deck, 1);
  assert.equal(deck.current, "c");

  deck = decide(deck, "skip");
  assert.deepEqual(deck.waiting, ["a", "b", "d"]);
  assert.equal(deck.current, "d");
  assert.deepEqual(lastDecision(deck), { id: "c", action: "skip", position: 2 });

  deck = restore(deck, "c");
  assert.deepEqual(deck.waiting, ["a", "b", "c", "d"]);
  assert.equal(deck.current, "c");
  assert.equal(lastDecision(deck), null);
  assert.deepEqual(progress(deck), { done: 0, total: 4, position: 1 });

  // Taking back something that was never decided changes nothing.
  assert.equal(restore(deck, "c"), deck);
  assert.equal(restore(deck, "zzz"), deck);
});

test("deciding the last paper in the queue shows the one before it", () => {
  let deck = startDeck(["a", "b", "c"]);

  deck = move(move(deck, 1), 1);
  deck = decide(deck, "save");

  assert.equal(deck.current, "b");
  assert.deepEqual(deck.waiting, ["a", "b"]);
});

test("an earlier decision can be put back after later ones", () => {
  let deck = startDeck(["a", "b", "c", "d"]);

  deck = decide(deck, "save");
  deck = decide(deck, "skip");
  deck = decide(deck, "skip");
  assert.deepEqual(deck.waiting, ["d"]);

  // The server refused "a": it returns to the front, the rest stays decided.
  deck = restore(deck, "a");
  assert.deepEqual(deck.waiting, ["a", "d"]);
  assert.equal(deck.current, "a");
  assert.deepEqual(deck.decided.map((entry) => entry.id), ["b", "c"]);

  // A position past the end of a shorter queue puts the paper last.
  let short = startDeck(["a", "b", "c"]);

  short = move(move(short, 1), 1);
  short = decide(short, "skip");
  short = decide(move(short, -1), "skip");
  short = decide(short, "skip");
  assert.deepEqual(short.waiting, []);
  short = restore(short, "c");
  assert.deepEqual(short.waiting, ["c"]);
});

test("a paper that is gone from the library is dropped, not put back", () => {
  let deck = startDeck(["a", "b"]);

  deck = decide(deck, "save");
  deck = forget(deck, "a");

  assert.deepEqual(deck.waiting, ["b"]);
  assert.equal(deck.current, "b");
  assert.equal(lastDecision(deck), null);
  assert.deepEqual(progress(deck), { done: 0, total: 1, position: 1 });
});

test("moving stays inside the queue and decides nothing", () => {
  let deck = startDeck(["a", "b"]);

  assert.equal(move(deck, -1), deck);
  deck = move(deck, 1);
  assert.equal(deck.current, "b");
  assert.equal(move(deck, 1), deck);
  assert.deepEqual(deck.decided, []);

  const empty = startDeck([]);

  assert.equal(empty.current, null);
  assert.equal(move(empty, 1), empty);
  assert.deepEqual(progress(empty), { done: 0, total: 0, position: 0 });
});

test("after signing in, only a path on this site is followed", () => {
  assert.equal(safeNextPath("/triage"), "/triage");
  assert.equal(safeNextPath("/paper/2106.09685?tab=brief"), "/paper/2106.09685?tab=brief");

  for (const value of [
    undefined,
    null,
    "",
    ["/triage"],
    "triage",
    "https://example.com/",
    "//example.com/",
    "/\\example.com",
    "/triage\nSet-Cookie: x=1",
  ]) {
    assert.equal(safeNextPath(value), "/triage");
  }

  assert.equal(safeNextPath("//example.com", "/"), "/");
});
