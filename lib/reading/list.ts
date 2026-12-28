import { formatAuthors } from "../triage/cards.ts";

// The reading list: what the owner saved, with what is still unread on top.
// Nothing in here touches the database.

export type ReadingRow = {
  id: string;
  arxiv_id: string;
  title: string | null;
  authors: string[] | null;
  verdict_at: string | null;
  read_at: string | null;
  tldr: string | null;
};

export type ReadingPaper = {
  id: string;
  arxivId: string;
  title: string;
  authors: string | null;
  tldr: string | null;
  savedAt: string | null;
  readAt: string | null;
  pdfUrl: string;
};

export function toReadingPaper(row: ReadingRow): ReadingPaper {
  return {
    id: row.id,
    arxivId: row.arxiv_id,
    title: row.title?.trim() || `arXiv ${row.arxiv_id}`,
    authors: formatAuthors(row.authors),
    tldr: row.tldr?.trim() || null,
    savedAt: row.verdict_at,
    readAt: row.read_at,
    pdfUrl: `https://arxiv.org/pdf/${row.arxiv_id}`,
  };
}

function newestFirst(pick: (paper: ReadingPaper) => string | null) {
  return (left: ReadingPaper, right: ReadingPaper) =>
    (pick(right) ?? "").localeCompare(pick(left) ?? "");
}

// Unread papers in the order they were saved, the latest first. Read ones
// below, the one read last first.
export function splitReadingList(papers: ReadingPaper[]) {
  return {
    unread: papers
      .filter((paper) => paper.readAt === null)
      .sort(newestFirst((paper) => paper.savedAt)),
    read: papers
      .filter((paper) => paper.readAt !== null)
      .sort(newestFirst((paper) => paper.readAt)),
  };
}

export type SavedProject = {
  id: string;
  // "Name: what to do", as it was saved.
  text: string;
  savedAt: string | null;
  paper: { arxivId: string; title: string } | null;
};

// A saved project reads "Name: what to do". The name becomes its heading.
export function splitProjectText(text: string) {
  const at = text.indexOf(": ");

  return at > 0 && at <= 120
    ? { title: text.slice(0, at), idea: text.slice(at + 2) }
    : { title: text, idea: null };
}
