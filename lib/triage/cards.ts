import { RELEVANCE_LABELS, type RelevanceLabel } from "../analysis/schema.ts";
import { listOf, textOf } from "../stored-json.ts";

// What the Triage screen shows of a paper. A card carries only what the one
// screen needs, so a long queue stays light; the rest of the brief is loaded
// when the owner opens the details.

export type TriageCard = {
  id: string;
  arxivId: string;
  title: string;
  authors: string | null;
  label: RelevanceLabel | null;
  score: number | null;
  // Why it matters to the owner. Private.
  why: string | null;
  tldr: string | null;
  evidence: { text: string; where: string | null } | null;
  caveat: string | null;
  pdfUrl: string;
};

export type PaperDetails = {
  plain: string | null;
  claims: Array<{ claim: string; evidence: string | null; where: string | null }>;
  method: string | null;
  caveats: string[];
  novelty: string | null;
  readingGuide: string | null;
  links: Array<{ kind: string; url: string }>;
  abstractUrl: string;
};

// The columns a card is made from.
export type TriageRow = {
  id: string;
  arxiv_id: string;
  title: string | null;
  authors: string[] | null;
  relevance_label: string | null;
  relevance_score: number | null;
  relevance: unknown;
  brief: unknown;
};

export const LABEL_NAMES: Record<RelevanceLabel, string> = {
  read: "Read",
  skim: "Skim",
  skip: "Likely skip",
};

const SHOWN_AUTHORS = 3;

// "A, B, C and 5 more". Long author lists would push the card's content down.
export function formatAuthors(authors: string[] | null) {
  const names = (authors ?? [])
    .map((name) => name.trim())
    .filter((name) => name.length > 0);

  if (names.length === 0) {
    return null;
  }

  if (names.length <= SHOWN_AUTHORS) {
    return names.join(", ");
  }

  return `${names.slice(0, SHOWN_AUTHORS).join(", ")} and ${names.length - SHOWN_AUTHORS} more`;
}

function toLabel(value: string | null): RelevanceLabel | null {
  return RELEVANCE_LABELS.find((label) => label === value) ?? null;
}

export function toTriageCard(row: TriageRow): TriageCard {
  const [claim] = listOf(row.brief, "claims");
  const [caveat] = listOf(row.brief, "caveats");
  const evidence = textOf(claim, "evidence");

  return {
    id: row.id,
    arxivId: row.arxiv_id,
    title: row.title?.trim() || `arXiv ${row.arxiv_id}`,
    authors: formatAuthors(row.authors),
    label: toLabel(row.relevance_label),
    score:
      typeof row.relevance_score === "number" &&
      row.relevance_score >= 1 &&
      row.relevance_score <= 5
        ? row.relevance_score
        : null,
    why: textOf(row.relevance, "reason"),
    tldr: textOf(row.brief, "tldr"),
    evidence: evidence ? { text: evidence, where: textOf(claim, "where") } : null,
    caveat:
      typeof caveat === "string" && caveat.trim().length > 0
        ? caveat.trim()
        : null,
    pdfUrl: `https://arxiv.org/pdf/${row.arxiv_id}`,
  };
}

// A link from a brief is printed in the paper and copied by a model. Only a
// web address becomes a link on the page.
function isWebAddress(value: string) {
  try {
    const url = new URL(value);

    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

export function toPaperDetails(arxivId: string, brief: unknown): PaperDetails {
  return {
    plain: textOf(brief, "tldr_plain"),
    claims: listOf(brief, "claims").flatMap((entry) => {
      const claim = textOf(entry, "claim");

      return claim
        ? [
            {
              claim,
              evidence: textOf(entry, "evidence"),
              where: textOf(entry, "where"),
            },
          ]
        : [];
    }),
    method: textOf(brief, "method"),
    caveats: listOf(brief, "caveats")
      .filter((caveat): caveat is string => typeof caveat === "string")
      .map((caveat) => caveat.trim())
      .filter((caveat) => caveat.length > 0),
    novelty: textOf(brief, "novelty"),
    readingGuide: textOf(brief, "reading_guide"),
    links: listOf(brief, "links").flatMap((entry) => {
      const url = textOf(entry, "url");

      return url && isWebAddress(url)
        ? [{ kind: textOf(entry, "kind") ?? "other", url }]
        : [];
    }),
    abstractUrl: `https://arxiv.org/abs/${arxivId}`,
  };
}
