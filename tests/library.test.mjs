import assert from "node:assert/strict";
import test from "node:test";

import {
  NO_FILTERS,
  PAGE_SIZE,
  countTags,
  describeOwnerStatus,
  filterLibrary,
  formatDay,
  hasFilters,
  libraryHref,
  pageOf,
  parseLibraryFilters,
  toLibraryPaper,
} from "../lib/library/papers.ts";

const NOW = new Date("2026-12-28T12:00:00Z");

function publicRow(overrides = {}) {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    arxiv_id: "2612.00001",
    title: "  Low-Rank Adapters at Scale  ",
    authors: ["Ada Lovelace", " ", "Alan Turing"],
    tags: ["fine-tuning", "Efficiency"],
    created_at: "2026-12-20T09:00:00Z",
    processing_status: "completed",
    abstract: "We study adapters on GLUE.",
    tldr: "Adapters match full fine-tuning.",
    ...overrides,
  };
}

function ownerRow(overrides = {}) {
  return {
    ...publicRow(),
    verdict: null,
    snoozed_until: null,
    relevance_label: "read",
    source: "scholar_inbox",
    read_at: null,
    ...overrides,
  };
}

test("where a paper stands for the owner", () => {
  const status = (columns) =>
    describeOwnerStatus(
      {
        processing_status: "completed",
        verdict: null,
        snoozed_until: null,
        ...columns,
      },
      NOW,
    );

  assert.equal(status({}), "waiting");
  assert.equal(status({ verdict: "save" }), "saved");
  assert.equal(status({ verdict: "skip" }), "skipped");
  assert.equal(status({ snoozed_until: "2027-01-04T12:00:00Z" }), "later");
  // A paper whose week is over waits again.
  assert.equal(status({ snoozed_until: "2026-12-27T12:00:00Z" }), "waiting");
  assert.equal(status({ processing_status: "pending" }), "in_progress");
  assert.equal(status({ processing_status: "processing" }), "in_progress");
  assert.equal(status({ processing_status: "failed" }), "failed");
  assert.equal(status({ processing_status: "refused" }), "failed");
  // A decision outlives a second analysis and a failed one.
  assert.equal(
    status({ verdict: "save", processing_status: "pending" }),
    "saved",
  );
  assert.equal(status({ verdict: "skip", processing_status: "failed" }), "skipped");
});

test("a visitor's library row carries nothing of the owner's", () => {
  const paper = toLibraryPaper(publicRow(), NOW);

  assert.equal(paper.owner, null);
  assert.equal(paper.title, "Low-Rank Adapters at Scale");
  assert.deepEqual(paper.authors, ["Ada Lovelace", "Alan Turing"]);
  assert.equal(paper.state, "ready");
  assert.deepEqual(Object.keys(paper).sort(), [
    "addedAt",
    "arxivId",
    "authors",
    "id",
    "owner",
    "searchText",
    "state",
    "tags",
    "title",
  ]);
});

test("the owner's library row says where the paper stands", () => {
  const paper = toLibraryPaper(
    ownerRow({ verdict: "save", read_at: "2026-12-22T08:00:00Z" }),
    NOW,
  );

  assert.deepEqual(paper.owner, {
    status: "saved",
    label: "read",
    source: "scholar_inbox",
    readAt: "2026-12-22T08:00:00Z",
  });
  // Anything that is not a Scholar Inbox paper was added by hand.
  assert.equal(
    toLibraryPaper(ownerRow({ source: "extension" }), NOW).owner.source,
    "manual",
  );
  assert.equal(
    toLibraryPaper(ownerRow({ relevance_label: "great" }), NOW).owner.label,
    null,
  );
});

test("a row without an id or a title is handled", () => {
  assert.equal(toLibraryPaper(publicRow({ id: null }), NOW), null);
  assert.equal(toLibraryPaper(publicRow({ arxiv_id: null }), NOW), null);

  const untitled = toLibraryPaper(
    publicRow({ title: null, processing_status: "pending", authors: null }),
    NOW,
  );

  assert.equal(untitled.title, "arXiv 2612.00001");
  assert.equal(untitled.state, "in_progress");
  assert.deepEqual(untitled.authors, []);
  assert.equal(
    toLibraryPaper(publicRow({ processing_status: "refused" }), NOW).state,
    "failed",
  );
});

test("filters are read from the page address", () => {
  assert.deepEqual(parseLibraryFilters({}, true), NO_FILTERS);
  assert.deepEqual(
    parseLibraryFilters(
      {
        q: "  adapters glue ",
        tag: "fine-tuning",
        author: "Ada Lovelace",
        added: "month",
        status: "saved",
        source: "manual",
        page: "3",
      },
      true,
    ),
    {
      q: "adapters glue",
      tag: "fine-tuning",
      author: "Ada Lovelace",
      added: "month",
      status: "saved",
      source: "manual",
      page: 3,
    },
  );
  // What is not understood is left out.
  assert.deepEqual(
    parseLibraryFilters(
      { added: "yesterday", status: "loved", source: "x", page: "-2", tag: "" },
      true,
    ),
    NO_FILTERS,
  );
  // A repeated parameter counts once, and a long one is cut.
  assert.equal(parseLibraryFilters({ q: ["one", "two"] }, false).q, "one");
  assert.equal(parseLibraryFilters({ q: "x".repeat(500) }, false).q.length, 200);
});

test("a visitor cannot filter by what only the owner knows", () => {
  const filters = parseLibraryFilters(
    { status: "saved", source: "manual", tag: "fine-tuning" },
    false,
  );

  assert.equal(filters.status, "any");
  assert.equal(filters.source, "any");
  assert.equal(filters.tag, "fine-tuning");
});

function library() {
  return [
    toLibraryPaper(ownerRow({ verdict: "save" }), NOW),
    toLibraryPaper(
      ownerRow({
        id: "00000000-0000-4000-8000-000000000002",
        arxiv_id: "2612.00002",
        title: "Retrieval for Long Documents",
        authors: ["Grace Hopper"],
        tags: ["retrieval"],
        created_at: "2026-10-01T09:00:00Z",
        abstract: "Chunking strategies compared.",
        tldr: "Late chunking wins on GLUE-like tasks.",
        source: "manual",
      }),
      NOW,
    ),
    toLibraryPaper(
      ownerRow({
        id: "00000000-0000-4000-8000-000000000003",
        arxiv_id: "2512.00003",
        title: "An Old Survey",
        authors: ["Ada Lovelace"],
        tags: [],
        created_at: "2025-06-01T09:00:00Z",
        abstract: null,
        tldr: null,
        verdict: "skip",
      }),
      NOW,
    ),
  ];
}

test("the search needs every word, wherever it appears", () => {
  const found = (q) =>
    filterLibrary(library(), { ...NO_FILTERS, q }, NOW).map(
      (paper) => paper.arxivId,
    );

  assert.deepEqual(found(""), ["2612.00001", "2612.00002", "2512.00003"]);
  // In the title, in the summary, in the abstract, among the authors.
  assert.deepEqual(found("ADAPTERS"), ["2612.00001"]);
  assert.deepEqual(found("glue"), ["2612.00001", "2612.00002"]);
  assert.deepEqual(found("chunking"), ["2612.00002"]);
  assert.deepEqual(found("lovelace"), ["2612.00001", "2512.00003"]);
  assert.deepEqual(found("lovelace survey"), ["2512.00003"]);
  assert.deepEqual(found("2612.00002"), ["2612.00002"]);
  assert.deepEqual(found("lovelace retrieval"), []);
});

test("tag, author, date, status and source narrow the list", () => {
  const found = (filters) =>
    filterLibrary(library(), { ...NO_FILTERS, ...filters }, NOW).map(
      (paper) => paper.arxivId,
    );

  assert.deepEqual(found({ tag: "efficiency" }), ["2612.00001"]);
  assert.deepEqual(found({ author: "ada lovelace" }), [
    "2612.00001",
    "2512.00003",
  ]);
  // A name has to match as a whole.
  assert.deepEqual(found({ author: "Ada" }), []);
  assert.deepEqual(found({ added: "week" }), []);
  assert.deepEqual(found({ added: "month" }), ["2612.00001"]);
  assert.deepEqual(found({ added: "year" }), ["2612.00001", "2612.00002"]);
  assert.deepEqual(found({ status: "saved" }), ["2612.00001"]);
  assert.deepEqual(found({ status: "waiting" }), ["2612.00002"]);
  assert.deepEqual(found({ status: "skipped" }), ["2512.00003"]);
  assert.deepEqual(found({ source: "manual" }), ["2612.00002"]);
  assert.deepEqual(found({ author: "Ada Lovelace", status: "skipped" }), [
    "2512.00003",
  ]);
});

test("a visitor's list has no status to filter by", () => {
  const visitors = [toLibraryPaper(publicRow(), NOW)];

  // Even a filter that slipped through finds nothing instead of telling.
  assert.deepEqual(
    filterLibrary(visitors, { ...NO_FILTERS, status: "saved" }, NOW),
    [],
  );
  assert.equal(filterLibrary(visitors, NO_FILTERS, NOW).length, 1);
});

test("a long list comes in pages", () => {
  const items = Array.from({ length: PAGE_SIZE * 2 + 5 }, (_, index) => index);

  assert.deepEqual(pageOf(items, 1).items, items.slice(0, PAGE_SIZE));
  assert.equal(pageOf(items, 1).pages, 3);
  assert.equal(pageOf(items, 3).items.length, 5);
  // A page past the end is the last one.
  assert.equal(pageOf(items, 99).page, 3);
  assert.equal(pageOf(items, 0).page, 1);
  assert.deepEqual(pageOf([], 4), { items: [], page: 1, pages: 1, total: 0 });
});

test("the address of the library names only what is not the default", () => {
  assert.equal(libraryHref(NO_FILTERS), "/library");
  assert.equal(hasFilters(NO_FILTERS), false);

  const filters = {
    ...NO_FILTERS,
    q: "low rank",
    tag: "fine-tuning",
    status: "saved",
    page: 2,
  };

  assert.equal(
    libraryHref(filters, { page: 2 }),
    "/library?q=low+rank&tag=fine-tuning&status=saved&page=2",
  );
  assert.equal(hasFilters(filters), true);
  // The page alone is not a filter.
  assert.equal(hasFilters({ ...NO_FILTERS, page: 3 }), false);
  // Changing a filter starts at the first page again.
  assert.equal(
    libraryHref(filters, { tag: null }),
    "/library?q=low+rank&status=saved",
  );
  assert.equal(
    libraryHref(NO_FILTERS, { author: "Ada Lovelace" }),
    "/library?author=Ada+Lovelace",
  );
  // What an address says is read back the same.
  assert.deepEqual(
    parseLibraryFilters(
      Object.fromEntries(
        new URL(libraryHref(filters, { page: 2 }), "https://x.test").searchParams,
      ),
      true,
    ),
    filters,
  );
});

test("the tags in use, the most common first", () => {
  const papers = [
    toLibraryPaper(publicRow({ tags: ["retrieval", "Agents"] }), NOW),
    toLibraryPaper(publicRow({ tags: ["Retrieval"] }), NOW),
    toLibraryPaper(publicRow({ tags: ["agents", "retrieval", "eval"] }), NOW),
  ];

  assert.deepEqual(countTags(papers), [
    { tag: "retrieval", count: 3 },
    { tag: "Agents", count: 2 },
    { tag: "eval", count: 1 },
  ]);
});

test("a day is written the same on the server and in the browser", () => {
  assert.equal(formatDay("2026-12-05T23:30:00Z"), "5 Dec 2026");
  assert.equal(formatDay("2026-01-31T00:00:00+02:00"), "30 Jan 2026");
  assert.equal(formatDay(null), null);
  assert.equal(formatDay("not a date"), null);
});
