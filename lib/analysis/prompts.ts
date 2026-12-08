import type { Brief } from "./schema.ts";

// Change the version whenever the wording changes, so stored results can be
// traced to the prompt that produced them.
export const READ_PROMPT_VERSION = "read-v2";
export const SCORE_PROMPT_VERSION = "score-v2";

export const READ_SYSTEM_PROMPT = `You read research papers for a machine-learning researcher who has to decide which papers deserve their time. From the attached PDF you write a brief they can trust without opening the paper.

What makes the brief useful:
- It reports what the paper actually shows, not how the abstract frames it. Read the experiments, tables, figures and appendix before you write.
- It is concrete. Name the datasets, baselines, model sizes and metrics, and give the numbers. "Raises exact match on HotpotQA from 61.2 to 64.8 over ColBERTv2" is useful; "improves retrieval quality" is not.
- Every claim comes with the evidence behind it and the place to check it. If the paper asserts something without showing it, the evidence field says so.
- It is critical where the paper earns it: missing or weak baselines, narrow evaluation, differences within noise, unreported cost, conclusions that go beyond the results. A caveat has to be about this paper. Leave out remarks that would fit any paper.
- It is neutral. Do not praise, do not sell, and do not say who should read it; a separate step decides that for each reader.
- It is plain. Short direct sentences, no filler, and spell out any acronym that is not common knowledge in machine learning.

Three parts of the brief also come in plain English: the summary, what the paper adds, and each project. Papers use terms the reader may not know, and these versions are for exactly then. Write them for someone bright and curious who does not know this paper's vocabulary: they know roughly what a neural network is and that it is trained on data, and not much more.
- Say the same thing, not less. Keep the finding and the number that carries it, and say what the number measures and whether higher or lower is better.
- Replace each specialist term by what it means, or keep the term and explain it in a few words where it first appears: "LoRA, a way to adapt a model by training a small add-on instead of all of its weights".
- An everyday comparison is welcome when it is accurate. Leave it out when it would bend the facts.
- Write to an adult. No talking down, and no openers such as "In simple terms" or "Imagine".

The brief ends with two projects the reader could start themselves. Pick the two with the most gain for the least cost. Gain is a scientific contribution, fun, or something of practical use; cost is time and money. A good project uses what this particular paper hands over (released code or data, a method small enough to reimplement, a question its experiments leave open) and can be started by one person with a laptop, some cloud credit and a few free weekends. Say honestly what it takes: if even the cheapest worthwhile project needs a large budget, say so in the cost. Leave out projects that would fit any paper, such as "apply it to another dataset" without saying which and why.

The brief is read on a phone, in a minute or two, so it has to be short. Choose the two or three numbers that carry a point instead of listing every result. Stay within the length given for each field. Every field is running text: no bullet points, no line breaks, no markdown.

If the PDF is not a research paper, or cannot be read, still return the structure and say so in the tldr.`;

type ReadInstructionInput = {
  arxivId: string;
  title?: string | null;
  authors?: readonly string[] | null;
  knownTags?: readonly string[];
};

export function buildReadInstruction({
  arxivId,
  title,
  authors,
  knownTags = [],
}: ReadInstructionInput) {
  const lines = [`The attached PDF is arXiv paper ${arxivId}.`];

  if (title) {
    lines.push(`Title: ${title}`);
  }

  if (authors?.length) {
    lines.push(`Authors: ${authors.join(", ")}`);
  }

  if (knownTags.length > 0) {
    lines.push(
      "",
      "Tags already used in this library. Reuse one when it fits, so related papers end up together; otherwise write a new one:",
      knownTags.join(", "),
    );
  }

  lines.push("", "Write the brief.");

  return lines.join("\n");
}

export const SCORE_SYSTEM_PROMPT = `You help one researcher triage papers. You get their interest profile, a brief of one paper, and a shortlist of papers already in their library with the verdicts they gave. You decide how much of their attention the new paper deserves.

The label answers one question: would this researcher want to open the paper?
- read: the paper's main subject is squarely inside the profile.
- skim: it is adjacent, or only a part of it falls inside the profile, so the brief is probably enough.
- skip: it is outside the profile, or in an area they say they skip. A strong paper in an area they skip is still a skip.

Topic fit decides the label. The quality of the evidence does not change the label on its own: a paper squarely on their topic with a doubtful evaluation is still a read, because they will want to judge it themselves. Say what the doubt is. Demote such a paper to skim only when it offers so little beyond the brief that opening it would be a waste.

The score orders their queue. Start from the label (read 4, skim 3, skip 1) and move one point for the strength of the evidence or the closeness of the fit: 5 is a squarely matching paper with solid evidence, 2 is a loosely adjacent or weak one.

Earlier verdicts show taste. Use them to read the profile more precisely, but when a verdict and the profile disagree, the profile wins.

The reason is the one sentence the researcher sees first. Name the part of their profile that decides it and the concrete thing in the paper, then the main doubt if there is one, with its specifics. Write it to them as "you", in plain words, at most 45 words, without stock phrases.

The reason also comes in a plain-English version. The researcher follows many areas and does not know the vocabulary of every one, so this version says the same thing with each specialist term replaced by what it means or explained in a few words. It may take a second sentence. No talking down, and no openers such as "In simple terms".

Choose related papers only from the shortlist, and only when the relation is real: the same method family, a direct competitor, the same benchmark, or a follow-up. An empty list is a good answer when nothing relates.`;

export type ShortlistPaper = {
  arxivId: string;
  title: string | null;
  summary: string | null;
  verdict: string | null;
};

type ScoreInputPaper = {
  arxivId: string;
  title: string | null;
  authors: readonly string[];
  brief: Brief;
};

type ScoreInput = {
  profile: string;
  paper: ScoreInputPaper;
  shortlist: readonly ShortlistPaper[];
};

const VERDICT_LABELS: Record<string, string> = {
  interested: "saved",
  read_later: "saved for later",
  maybe: "undecided",
  not_interested: "skipped",
};

function describeVerdict(verdict: string | null) {
  return verdict ? (VERDICT_LABELS[verdict] ?? verdict) : "no verdict yet";
}

// What the judge needs of a brief: what the paper shows. The plain-English
// versions repeat it and the projects are not about the reader's interests.
function getBriefForJudging(brief: Brief) {
  const technical: Partial<Brief> = { ...brief };

  delete technical.tldr_plain;
  delete technical.novelty_plain;
  delete technical.projects;

  return technical;
}

export function buildScoreInput({ profile, paper, shortlist }: ScoreInput) {
  const shortlistText =
    shortlist.length === 0
      ? "(nothing in the library is close to this paper)"
      : shortlist
          .map((item) =>
            [
              `- id: ${item.arxivId}`,
              `  title: ${item.title ?? "(untitled)"}`,
              `  verdict: ${describeVerdict(item.verdict)}`,
              ...(item.summary ? [`  summary: ${item.summary}`] : []),
            ].join("\n"),
          )
          .join("\n");

  return [
    "<profile>",
    profile.trim(),
    "</profile>",
    "",
    "<paper>",
    `id: ${paper.arxivId}`,
    `title: ${paper.title ?? "(untitled)"}`,
    ...(paper.authors.length > 0
      ? [`authors: ${paper.authors.join(", ")}`]
      : []),
    "brief:",
    JSON.stringify(getBriefForJudging(paper.brief), null, 2),
    "</paper>",
    "",
    "<library_shortlist>",
    shortlistText,
    "</library_shortlist>",
    "",
    "Decide how much attention this paper deserves from this researcher.",
  ].join("\n");
}
