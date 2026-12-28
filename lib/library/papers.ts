import { RELEVANCE_LABELS, type RelevanceLabel } from "../analysis/schema.ts";

// The library: every paper, and the search and filters over it. Nothing in
// here touches the database, so all of it can be tested on its own.
//
// A visitor's library is made from the public view and carries no owner
// facts; the owner's is made from the papers table and does.

// Where a paper stands for the owner.
export const OWNER_STATUSES = [
  "waiting",
  "saved",
  "skipped",
  "later",
  "in_progress",
  "failed",
] as const;

export type OwnerStatus = (typeof OWNER_STATUSES)[number];

export const PAPER_SOURCES = ["scholar_inbox", "manual"] as const;

export type PaperSource = (typeof PAPER_SOURCES)[number];

export type OwnerFacts = {
  status: OwnerStatus;
  label: RelevanceLabel | null;
  source: PaperSource;
  readAt: string | null;
};

export type LibraryPaper = {
  id: string;
  arxivId: string;
  title: string;
  authors: string[];
  tags: string[];
  addedAt: string | null;
  // Whether there is something to read yet.
  state: "ready" | "in_progress" | "failed";
  // What the search looks through, in lower case: title, authors, tags, the
  // abstract and the short summary.
  searchText: string;
  // Null for a visitor.
  owner: OwnerFacts | null;
};

// The columns of the public view a library row is made from.
export type PublicLibraryRow = {
  id: string | null;
  arxiv_id: string | null;
  title: string | null;
  authors: string[] | null;
  tags: string[] | null;
  created_at: string | null;
  processing_status: string | null;
  abstract: string | null;
  tldr: string | null;
};

// The owner's columns on top of those.
export type OwnerLibraryRow = PublicLibraryRow & {
  verdict: string | null;
  snoozed_until: string | null;
  relevance_label: string | null;
  source: string | null;
  read_at: string | null;
};

type DecisionColumns = {
  processing_status: string | null;
  verdict: string | null;
  snoozed_until: string | null;
};

// A decision outlives a second analysis: a saved paper that is being read
// again is still saved.
export function describeOwnerStatus(
  paper: DecisionColumns,
  now: Date,
): OwnerStatus {
  if (paper.verdict === "save") {
    return "saved";
  }

  if (paper.verdict === "skip") {
    return "skipped";
  }

  if (
    paper.processing_status === "failed" ||
    paper.processing_status === "refused"
  ) {
    return "failed";
  }

  if (paper.processing_status !== "completed") {
    return "in_progress";
  }

  if (
    paper.snoozed_until &&
    new Date(paper.snoozed_until).getTime() > now.getTime()
  ) {
    return "later";
  }

  return "waiting";
}

function cleanList(values: string[] | null) {
  return (values ?? [])
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}

function isOwnerRow(
  row: PublicLibraryRow | OwnerLibraryRow,
): row is OwnerLibraryRow {
  return "verdict" in row;
}

// Null for a row without an id, which the view's types allow but no paper has.
export function toLibraryPaper(
  row: PublicLibraryRow | OwnerLibraryRow,
  now: Date,
): LibraryPaper | null {
  if (!row.id || !row.arxiv_id) {
    return null;
  }

  const title = row.title?.trim() || `arXiv ${row.arxiv_id}`;
  const authors = cleanList(row.authors);
  const tags = cleanList(row.tags);

  return {
    id: row.id,
    arxivId: row.arxiv_id,
    title,
    authors,
    tags,
    addedAt: row.created_at,
    state:
      row.processing_status === "completed"
        ? "ready"
        : row.processing_status === "failed" ||
            row.processing_status === "refused"
          ? "failed"
          : "in_progress",
    searchText: [
      title,
      row.arxiv_id,
      ...authors,
      ...tags,
      row.abstract ?? "",
      row.tldr ?? "",
    ]
      .join("\n")
      .toLowerCase(),
    owner: isOwnerRow(row)
      ? {
          status: describeOwnerStatus(row, now),
          label:
            RELEVANCE_LABELS.find((label) => label === row.relevance_label) ??
            null,
          source: row.source === "scholar_inbox" ? "scholar_inbox" : "manual",
          readAt: row.read_at,
        }
      : null,
  };
}

export const ADDED_OPTIONS = [
  { value: "any", label: "Any time", days: null },
  { value: "week", label: "Past week", days: 7 },
  { value: "month", label: "Past month", days: 30 },
  { value: "year", label: "Past year", days: 365 },
] as const;

export type AddedFilter = (typeof ADDED_OPTIONS)[number]["value"];

export type LibraryFilters = {
  q: string;
  tag: string | null;
  author: string | null;
  added: AddedFilter;
  // The two below are the owner's. A visitor's are always "any".
  status: OwnerStatus | "any";
  source: PaperSource | "any";
  page: number;
};

export const NO_FILTERS: LibraryFilters = {
  q: "",
  tag: null,
  author: null,
  added: "any",
  status: "any",
  source: "any",
  page: 1,
};

const MAX_TEXT_LENGTH = 200;

type SearchParams = Record<string, string | string[] | undefined>;

function firstValue(value: string | string[] | undefined) {
  const text = Array.isArray(value) ? value[0] : value;

  return typeof text === "string" ? text.trim().slice(0, MAX_TEXT_LENGTH) : "";
}

// Reads the filters from a page address. Whatever is not understood is left
// out, and a visitor cannot filter by what only the owner knows: asking for
// "saved" must not tell anyone which papers were saved.
export function parseLibraryFilters(
  params: SearchParams,
  owner: boolean,
): LibraryFilters {
  const added = firstValue(params.added);
  const status = firstValue(params.status);
  const source = firstValue(params.source);
  const page = Number.parseInt(firstValue(params.page), 10);

  return {
    q: firstValue(params.q),
    tag: firstValue(params.tag) || null,
    author: firstValue(params.author) || null,
    added: ADDED_OPTIONS.find((option) => option.value === added)?.value ?? "any",
    status: owner
      ? (OWNER_STATUSES.find((value) => value === status) ?? "any")
      : "any",
    source: owner
      ? (PAPER_SOURCES.find((value) => value === source) ?? "any")
      : "any",
    page: Number.isInteger(page) && page > 1 ? page : 1,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

function sameText(left: string, right: string) {
  return left.toLowerCase() === right.toLowerCase();
}

// The papers that pass every filter, in the order given. Every word of the
// search has to appear somewhere in the paper.
export function filterLibrary(
  papers: LibraryPaper[],
  filters: LibraryFilters,
  now: Date,
) {
  const words = filters.q.toLowerCase().split(/\s+/).filter(Boolean);
  const days = ADDED_OPTIONS.find(
    (option) => option.value === filters.added,
  )?.days;
  const addedAfter = days ? now.getTime() - days * DAY_MS : null;
  const { tag, author } = filters;

  return papers.filter((paper) => {
    if (!words.every((word) => paper.searchText.includes(word))) {
      return false;
    }

    if (tag && !paper.tags.some((value) => sameText(value, tag))) {
      return false;
    }

    if (author && !paper.authors.some((value) => sameText(value, author))) {
      return false;
    }

    if (
      addedAfter !== null &&
      !(paper.addedAt && new Date(paper.addedAt).getTime() >= addedAfter)
    ) {
      return false;
    }

    if (filters.status !== "any" && paper.owner?.status !== filters.status) {
      return false;
    }

    if (filters.source !== "any" && paper.owner?.source !== filters.source) {
      return false;
    }

    return true;
  });
}

export const PAGE_SIZE = 40;

// One page of a list. A page number past the end gives the last page.
export function pageOf<Item>(items: Item[], page: number) {
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const current = Math.min(Math.max(1, page), pages);

  return {
    items: items.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE),
    page: current,
    pages,
    total: items.length,
  };
}

// The address of the library with these filters. A filter at its default
// is left out, and changing any filter starts at the first page again.
export function libraryHref(
  filters: LibraryFilters,
  change: Partial<LibraryFilters> = {},
) {
  const next = {
    ...filters,
    ...("page" in change ? {} : { page: 1 }),
    ...change,
  };
  const params = new URLSearchParams();

  if (next.q) {
    params.set("q", next.q);
  }

  if (next.tag) {
    params.set("tag", next.tag);
  }

  if (next.author) {
    params.set("author", next.author);
  }

  if (next.added !== "any") {
    params.set("added", next.added);
  }

  if (next.status !== "any") {
    params.set("status", next.status);
  }

  if (next.source !== "any") {
    params.set("source", next.source);
  }

  if (next.page > 1) {
    params.set("page", String(next.page));
  }

  const query = params.toString();

  return query ? `/library?${query}` : "/library";
}

export function hasFilters(filters: LibraryFilters) {
  return libraryHref(filters, { page: 1 }) !== "/library";
}

// The tags in use, the most common first, for the tag filter.
export function countTags(papers: LibraryPaper[]) {
  const counts = new Map<string, { tag: string; count: number }>();

  for (const paper of papers) {
    for (const tag of paper.tags) {
      const key = tag.toLowerCase();
      const entry = counts.get(key);

      if (entry) {
        entry.count += 1;
      } else {
        counts.set(key, { tag, count: 1 });
      }
    }
  }

  return [...counts.values()].sort(
    (left, right) =>
      right.count - left.count || left.tag.localeCompare(right.tag),
  );
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

// "12 Dec 2026". Written out by hand so the server and the browser agree
// whatever their language settings are.
export function formatDay(value: string | null) {
  if (!value) {
    return null;
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}
