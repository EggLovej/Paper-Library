import { listOf, textOf } from "../stored-json.ts";

// A brief as the screens show it. Briefs are stored as JSON and older ones
// lack fields that newer ones have, so every field is read without trusting
// its shape, and a missing one is simply not shown.

export type BriefClaim = {
  claim: string;
  evidence: string | null;
  where: string | null;
};

export type BriefProject = {
  title: string;
  idea: string | null;
  gain: string | null;
  cost: string | null;
  plain: string | null;
};

export type BriefLink = { kind: string; url: string };

export type BriefView = {
  tldr: string | null;
  tldrPlain: string | null;
  novelty: string | null;
  noveltyPlain: string | null;
  claims: BriefClaim[];
  method: string | null;
  caveats: string[];
  readingGuide: string | null;
  projects: BriefProject[];
  links: BriefLink[];
};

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

export function toBriefView(brief: unknown): BriefView {
  return {
    tldr: textOf(brief, "tldr"),
    tldrPlain: textOf(brief, "tldr_plain"),
    novelty: textOf(brief, "novelty"),
    noveltyPlain: textOf(brief, "novelty_plain"),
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
    readingGuide: textOf(brief, "reading_guide"),
    projects: listOf(brief, "projects").flatMap((entry) => {
      const title = textOf(entry, "title");

      return title
        ? [
            {
              title,
              idea: textOf(entry, "idea"),
              gain: textOf(entry, "gain"),
              cost: textOf(entry, "cost"),
              plain: textOf(entry, "plain"),
            },
          ]
        : [];
    }),
    links: listOf(brief, "links").flatMap((entry) => {
      const url = textOf(entry, "url");

      return url && isWebAddress(url)
        ? [{ kind: textOf(entry, "kind") ?? "other", url }]
        : [];
    }),
  };
}

// The text a project is saved under. It names the project and says what to
// do, so a saved project still makes sense without its paper.
export function projectIdeaText(project: BriefProject) {
  return project.idea ? `${project.title}: ${project.idea}` : project.title;
}

// The summary from before briefs existed: three texts, each in a technical
// and a plain version.
export type EarlierSummary = {
  overview: { technical: string | null; plain: string | null };
  contributions: { technical: string | null; plain: string | null };
  priorWork: { technical: string | null; plain: string | null };
};

export function toEarlierSummary(row: unknown): EarlierSummary {
  return {
    overview: {
      technical: textOf(row, "summary_overview"),
      plain: textOf(row, "summary_overview_easy"),
    },
    contributions: {
      technical: textOf(row, "summary_contributions"),
      plain: textOf(row, "summary_contributions_easy"),
    },
    priorWork: {
      technical: textOf(row, "summary_prior_work_delta"),
      plain: textOf(row, "summary_prior_work_delta_easy"),
    },
  };
}

export type RelatedPaper = { arxivId: string; note: string | null };

// Why a paper matters to the owner. Private: it is written against the
// owner's interest profile.
export type RelevanceView = {
  reason: string | null;
  reasonPlain: string | null;
  related: RelatedPaper[];
};

export function toRelevanceView(relevance: unknown): RelevanceView | null {
  if (!relevance || typeof relevance !== "object") {
    return null;
  }

  return {
    reason: textOf(relevance, "reason"),
    reasonPlain: textOf(relevance, "reason_plain"),
    related: listOf(relevance, "related").flatMap((entry) => {
      const arxivId = textOf(entry, "arxiv_id");

      return arxivId ? [{ arxivId, note: textOf(entry, "note") }] : [];
    }),
  };
}
