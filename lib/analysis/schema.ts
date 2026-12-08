import { z } from "zod";

// The field descriptions travel to the model with the schema, so they are
// written as instructions.

export const PAPER_TYPES = [
  "method",
  "empirical_study",
  "benchmark_or_dataset",
  "survey",
  "position",
  "theory",
  "system",
  "other",
] as const;

export const LINK_KINDS = ["code", "data", "models", "project", "other"] as const;

const MAX_CLAIMS = 4;
const MAX_PROJECTS = 2;
const MAX_CAVEATS = 4;
const MAX_TAGS = 5;
const MAX_LINKS = 6;
const MAX_RELATED = 3;

// What the paper says and how well it shows it. Written without knowing who
// reads it, so it can be shown to anyone. Three parts come in a second,
// plain-English version for a reader who does not know the paper's vocabulary.
export const BriefSchema = z.object({
  tldr: z
    .string()
    .describe(
      "The main result in one or two sentences, at most 45 words, with the headline number where there is one. State what was found, not what the paper is about. Doubts go into the caveats, not here.",
    ),
  tldr_plain: z
    .string()
    .describe(
      "The plain-English version of the tldr, in two to four sentences of at most 90 words together: what the paper is about, what was found, and why that matters, with every specialist term explained or replaced.",
    ),
  paper_type: z
    .enum(PAPER_TYPES)
    .describe("The kind of contribution that best describes the paper."),
  claims: z
    .array(
      z.object({
        claim: z
          .string()
          .describe("What the authors claim, in one sentence of at most 30 words."),
        evidence: z
          .string()
          .describe(
            "The result that supports the claim, in one or two sentences of at most 45 words together: the decisive numbers with their dataset and baseline. If the support is weak, indirect or missing, say so.",
          ),
        where: z
          .string()
          .describe(
            "Where the evidence is in the PDF, for example 'Table 2, p. 6' or 'Section 4.3, p. 8'. Page numbers count PDF pages from 1.",
          ),
      }),
    )
    .describe(
      "The paper's main claims, most important first. At most four; fewer if the paper makes fewer.",
    ),
  method: z
    .string()
    .describe(
      "How it works, in three sentences of at most 80 words together, concrete enough that a practitioner could say what is done differently from the usual approach.",
    ),
  caveats: z
    .array(z.string())
    .describe(
      "Up to four limitations or reasons for doubt that are specific to this paper, most serious first. Each is one sentence of at most 35 words. Leave out generic remarks that would fit any paper.",
    ),
  novelty: z
    .string()
    .describe(
      "What the paper adds to research: the new idea, method or finding compared with prior work, in one to three sentences of at most 60 words together. Name the closest earlier methods or papers and state the difference.",
    ),
  novelty_plain: z
    .string()
    .describe(
      "The plain-English version of the novelty, in two to four sentences of at most 90 words together: how this was done before, what this paper does differently, and what that makes possible.",
    ),
  projects: z
    .array(
      z.object({
        title: z
          .string()
          .describe("A name for the project, at most eight words."),
        idea: z
          .string()
          .describe(
            "What to build or test, in one or two sentences of at most 50 words, concrete enough to start: what to use from the paper (its method, code, data or an open question), on what, and which result would count as success.",
          ),
        gain: z
          .string()
          .describe(
            "What it would give, in one sentence of at most 30 words. Say which kind of gain it is: scientific contribution, fun, or practical use.",
          ),
        cost: z
          .string()
          .describe(
            "A rough estimate of the time and money it takes, at most 25 words, for example 'two weekends and about $30 of GPU time'. Name what the estimate hangs on if it is uncertain.",
          ),
        plain: z
          .string()
          .describe(
            "The whole project in plain English, in two or three sentences of at most 70 words together: what you would do, what you would get out of it, and what it takes.",
          ),
      }),
    )
    .describe(
      "Exactly two projects that one person or a small team could start after reading this paper, chosen for the most gain at the least cost, the better ratio first. Gain is scientific contribution, fun or practical use; cost is time and money. They build on what this paper provides and differ from each other in kind.",
    ),
  links: z
    .array(
      z.object({
        kind: z.enum(LINK_KINDS),
        url: z.string().describe("The URL exactly as printed in the paper."),
      }),
    )
    .describe(
      "Links to code, data, model weights or a project page that are printed in the paper. Empty if there are none. Never guess a URL.",
    ),
  tags: z
    .array(z.string())
    .describe(
      "Two to five short lowercase topic tags of one to three words, specific enough to group related papers, for example 'low-rank adaptation' or 'dense retrieval'.",
    ),
  reading_guide: z
    .string()
    .describe(
      "For a reader with ten minutes: the two or three sections, figures or tables to look at, in order, with page numbers and what each one gives them. One paragraph of at most 70 words.",
    ),
});

// A brief as a model writes it today.
export type WrittenBrief = z.infer<typeof BriefSchema>;

// A brief as it is stored. Briefs from before the plain-English versions and
// the projects existed do not have them.
export const StoredBriefSchema = BriefSchema.partial({
  tldr_plain: true,
  novelty_plain: true,
  projects: true,
});

export type Brief = z.infer<typeof StoredBriefSchema>;

export const RELEVANCE_LABELS = ["read", "skim", "skip"] as const;

export type RelevanceLabel = (typeof RELEVANCE_LABELS)[number];

// How much of one particular reader's attention the paper deserves. Private
// to that reader.
export const RelevanceSchema = z.object({
  label: z
    .enum(RELEVANCE_LABELS)
    .describe(
      "read: the main subject is squarely inside the profile. skim: adjacent or only partly inside; the brief is probably enough. skip: outside the profile or in an area the reader says they skip.",
    ),
  score: z
    .number()
    .int()
    .describe(
      "1 to 5, for ordering the queue. read is 4 or 5, skim is 2 or 3, skip is 1 or 2; within the label, stronger evidence and a closer fit score higher.",
    ),
  reason: z
    .string()
    .describe(
      "One sentence of at most 45 words addressed to the reader as 'you': the part of their profile that decides it, the concrete thing in the paper, and the main doubt if there is one.",
    ),
  reason_plain: z
    .string()
    .describe(
      "The same verdict in plain English, in one or two sentences of at most 60 words together, still addressed to the reader as 'you': explain or replace every specialist term, so it can be understood without knowing the paper's vocabulary.",
    ),
  related: z
    .array(
      z.object({
        arxiv_id: z
          .string()
          .describe("The id of a shortlist paper, exactly as given."),
        note: z
          .string()
          .describe(
            "How this paper relates to it, in a few words: 'extends', 'competes with', 'same benchmark as', and what.",
          ),
      }),
    )
    .describe(
      "Up to three papers from the shortlist that truly relate to this one. Empty if none do.",
    ),
});

export type Relevance = z.infer<typeof RelevanceSchema>;

// A stored relevance note. Notes from before the plain-English reason existed
// do not have it.
export type StoredRelevance = Omit<Relevance, "reason_plain"> & {
  reason_plain?: string;
};

function cleanText(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function isHttpUrl(value: string) {
  try {
    const url = new URL(value);

    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

// The schema sent to the model cannot limit list lengths or number ranges, so
// the limits are enforced here.
export function normalizeBrief(brief: WrittenBrief): WrittenBrief {
  const tags: string[] = [];

  for (const rawTag of brief.tags) {
    const tag = cleanText(rawTag).toLowerCase();

    if (tag && !tags.includes(tag)) {
      tags.push(tag);
    }
  }

  const links: WrittenBrief["links"] = [];

  for (const link of brief.links) {
    const url = link.url.trim();

    if (isHttpUrl(url) && !links.some((known) => known.url === url)) {
      links.push({ kind: link.kind, url });
    }
  }

  return {
    tldr: cleanText(brief.tldr),
    tldr_plain: cleanText(brief.tldr_plain),
    paper_type: brief.paper_type,
    claims: brief.claims.slice(0, MAX_CLAIMS).map((claim) => ({
      claim: cleanText(claim.claim),
      evidence: cleanText(claim.evidence),
      where: cleanText(claim.where),
    })),
    method: cleanText(brief.method),
    caveats: brief.caveats.map(cleanText).filter(Boolean).slice(0, MAX_CAVEATS),
    novelty: cleanText(brief.novelty),
    novelty_plain: cleanText(brief.novelty_plain),
    projects: brief.projects
      .map((project) => ({
        title: cleanText(project.title),
        idea: cleanText(project.idea),
        gain: cleanText(project.gain),
        cost: cleanText(project.cost),
        plain: cleanText(project.plain),
      }))
      .filter((project) => project.title && project.idea)
      .slice(0, MAX_PROJECTS),
    links: links.slice(0, MAX_LINKS),
    tags: tags.slice(0, MAX_TAGS),
    reading_guide: cleanText(brief.reading_guide),
  };
}

// Keeps only related papers that were actually offered, so the model cannot
// point at a paper that is not in the library.
export function normalizeRelevance(
  relevance: Relevance,
  shortlistIds: readonly string[],
): Relevance {
  const related: Relevance["related"] = [];

  for (const item of relevance.related) {
    const arxivId = item.arxiv_id.trim();

    if (
      shortlistIds.includes(arxivId) &&
      !related.some((known) => known.arxiv_id === arxivId)
    ) {
      related.push({ arxiv_id: arxivId, note: cleanText(item.note) });
    }
  }

  return {
    label: relevance.label,
    score: Math.min(5, Math.max(1, Math.round(relevance.score))),
    reason: cleanText(relevance.reason),
    reason_plain: cleanText(relevance.reason_plain),
    related: related.slice(0, MAX_RELATED),
  };
}
