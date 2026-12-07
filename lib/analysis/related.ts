// Picks the library papers worth showing to the model next to a new paper.
// The model only annotates this shortlist, so it can never name a paper that
// is not in the library.

export type LibraryPaper = {
  arxivId: string;
  title: string | null;
  tags: readonly string[];
  // One or two sentences about the paper: the brief's tldr, or an older
  // summary for papers that have no brief yet.
  summary: string | null;
  verdict: string | null;
};

type RelatedTarget = {
  arxivId: string;
  title: string | null;
  tags: readonly string[];
  summary: string | null;
};

const DEFAULT_LIMIT = 8;
const MINIMUM_SCORE = 3;
const TAG_WEIGHT = 4;
const TITLE_WORD_WEIGHT = 2;
const SUMMARY_WORD_WEIGHT = 1;
const MAX_SUMMARY_WORD_POINTS = 6;

// Words that say nothing about a paper's topic.
const COMMON_WORDS = new Set(
  (
    "a an and are as at be been by can for from has have how in into is it its " +
    "more new not of on or our over than that the their them these this to " +
    "towards toward under using use used via we what when where which while " +
    "with within without based approach approaches method methods model models " +
    "paper propose proposed results show shows study task tasks training " +
    "learning large language neural network networks data"
  ).split(" "),
);

function toWords(text: string | null) {
  const words = new Set<string>();

  for (const rawWord of (text ?? "").toLowerCase().split(/[^a-z0-9]+/)) {
    // Fold simple plurals, so "embeddings" meets "embedding".
    const word =
      rawWord.length > 4 && rawWord.endsWith("s")
        ? rawWord.slice(0, -1)
        : rawWord;

    if (word.length > 2 && !COMMON_WORDS.has(word)) {
      words.add(word);
    }
  }

  return words;
}

function countShared(left: Set<string>, right: Set<string>) {
  let shared = 0;

  for (const value of left) {
    if (right.has(value)) {
      shared += 1;
    }
  }

  return shared;
}

export function pickRelatedShortlist(
  target: RelatedTarget,
  library: readonly LibraryPaper[],
  limit = DEFAULT_LIMIT,
) {
  const targetTags = new Set(target.tags.map((tag) => tag.toLowerCase()));
  const targetTitleWords = toWords(target.title);
  const targetSummaryWords = toWords(target.summary);

  return library
    .filter((paper) => paper.arxivId !== target.arxivId)
    .map((paper) => {
      const sharedTags = countShared(
        targetTags,
        new Set(paper.tags.map((tag) => tag.toLowerCase())),
      );
      const sharedTitleWords = countShared(
        targetTitleWords,
        toWords(paper.title),
      );
      const sharedSummaryWords = countShared(
        targetSummaryWords,
        toWords(paper.summary),
      );

      return {
        paper,
        score:
          sharedTags * TAG_WEIGHT +
          sharedTitleWords * TITLE_WORD_WEIGHT +
          Math.min(
            sharedSummaryWords * SUMMARY_WORD_WEIGHT,
            MAX_SUMMARY_WORD_POINTS,
          ),
      };
    })
    .filter((candidate) => candidate.score >= MINIMUM_SCORE)
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.paper.arxivId.localeCompare(right.paper.arxivId),
    )
    .slice(0, limit)
    .map((candidate) => candidate.paper);
}

// The tags used most across the library, offered to the model for reuse so
// that related papers end up under the same tag.
export function rankKnownTags(
  tagLists: readonly (readonly string[] | null)[],
  limit = 60,
) {
  const counts = new Map<string, number>();

  for (const tags of tagLists) {
    for (const tag of tags ?? []) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .sort(
      ([leftTag, leftCount], [rightTag, rightCount]) =>
        rightCount - leftCount || leftTag.localeCompare(rightTag),
    )
    .slice(0, limit)
    .map(([tag]) => tag);
}
