import type { PaperRating } from "./paper-ratings.ts";
import type { SupabaseServerClient } from "./supabase/server.ts";

// The owner's decision about a paper, and the one place that writes it. The
// web app, the browser extension and the Telegram bot all go through here, so
// a paper cannot end up saved in one place and waiting in another.
//
// A paper waits for a decision until it is saved or skipped. "Later" leaves it
// undecided and takes it out of the queue for a week.
//
// The four ratings of the first interface still exist beside the verdict and
// are written along with it, until that interface is replaced.

export const VERDICTS = ["save", "skip"] as const;

export type Verdict = (typeof VERDICTS)[number];

// What the owner can do with a paper. "clear" takes a decision back.
export type VerdictAction = Verdict | "later" | "clear";

// "telegram_bulk" is "Skip all" on the list of likely skips. Scholar Inbox is
// only told about papers that were decided one by one: a trigger on the
// papers table notes the rating to send in the same statement that writes the
// verdict (see the scholar_inbox_sync migration), so nothing here has to.
export type VerdictSource =
  | "web"
  | "telegram"
  | "telegram_bulk"
  | "extension";

export const LATER_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

export type VerdictColumns = {
  verdict: Verdict | null;
  verdict_at: string | null;
  verdict_source: VerdictSource | null;
  snoozed_until: string | null;
  rating: PaperRating | null;
  updated_at: string;
};

const RATING_OF_VERDICT: Record<Verdict, PaperRating> = {
  save: "interested",
  skip: "not_interested",
};

// What a decision writes into a paper's row.
export function describeVerdictChange(
  action: VerdictAction,
  source: VerdictSource,
  now: Date,
): VerdictColumns {
  const at = now.toISOString();

  if (action === "clear") {
    return {
      verdict: null,
      verdict_at: null,
      verdict_source: null,
      snoozed_until: null,
      rating: null,
      updated_at: at,
    };
  }

  if (action === "later") {
    return {
      verdict: null,
      verdict_at: at,
      verdict_source: source,
      snoozed_until: new Date(now.getTime() + LATER_DAYS * DAY_MS).toISOString(),
      rating: null,
      updated_at: at,
    };
  }

  return {
    verdict: action,
    verdict_at: at,
    verdict_source: source,
    snoozed_until: null,
    rating: RATING_OF_VERDICT[action],
    updated_at: at,
  };
}

// The same for one of the four ratings of the first interface. "Save" and
// "Reading stack" both save, "Toss" skips, and a paper on the "Maybe pile"
// keeps that rating but waits for a decision.
export function describeRatingChange(
  rating: PaperRating | null,
  source: VerdictSource,
  now: Date,
): VerdictColumns {
  if (rating === null) {
    return describeVerdictChange("clear", source, now);
  }

  if (rating === "maybe") {
    return { ...describeVerdictChange("clear", source, now), rating };
  }

  return {
    ...describeVerdictChange(
      rating === "not_interested" ? "skip" : "save",
      source,
      now,
    ),
    rating,
  };
}

// Whether a paper with these columns waits for a decision at this moment.
export function isWaiting(
  paper: {
    processing_status: string;
    verdict: string | null;
    snoozed_until: string | null;
  },
  now: Date,
) {
  return (
    paper.processing_status === "completed" &&
    paper.verdict === null &&
    (paper.snoozed_until === null ||
      new Date(paper.snoozed_until).getTime() <= now.getTime())
  );
}

// The same condition as a database filter.
export function waitingFilter(now: Date) {
  return `snoozed_until.is.null,snoozed_until.lte.${now.toISOString()}`;
}

async function writeVerdictColumns(
  supabase: SupabaseServerClient,
  paperId: string,
  columns: VerdictColumns,
) {
  const { data, error } = await supabase
    .from("papers")
    .update(columns)
    .eq("id", paperId)
    .select("*")
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

// Records a decision and returns the paper, or null when there is no such
// paper. Deciding the same thing twice leaves the paper as it is.
export async function setVerdict(
  supabase: SupabaseServerClient,
  paperId: string,
  action: VerdictAction,
  source: VerdictSource,
  now = new Date(),
) {
  return writeVerdictColumns(
    supabase,
    paperId,
    describeVerdictChange(action, source, now),
  );
}

export async function setVerdictFromRating(
  supabase: SupabaseServerClient,
  paperId: string,
  rating: PaperRating | null,
  source: VerdictSource,
  now = new Date(),
) {
  return writeVerdictColumns(
    supabase,
    paperId,
    describeRatingChange(rating, source, now),
  );
}

// "Skip all" under a list of likely skips: skips the papers that list named and
// that still wait as likely skips. The list marked them with the moment it was
// sent. They share one moment as their verdict time, which is how
// undoSkippedList finds them again.
export async function skipListedPapers(
  supabase: SupabaseServerClient,
  listedAt: Date,
  now = new Date(),
) {
  const { data, error } = await supabase
    .from("papers")
    .update(describeVerdictChange("skip", "telegram_bulk", now))
    .eq("processing_status", "completed")
    .eq("relevance_label", "skip")
    .eq("telegram_sent_at", listedAt.toISOString())
    .is("verdict", null)
    // A paper the owner has put on the Maybe pile is theirs to decide.
    .is("rating", null)
    .or(waitingFilter(now))
    .select("id");

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []).length;
}

export async function undoSkippedList(
  supabase: SupabaseServerClient,
  skippedAt: Date,
  now = new Date(),
) {
  const { data, error } = await supabase
    .from("papers")
    .update(describeVerdictChange("clear", "telegram_bulk", now))
    .eq("verdict", "skip")
    .eq("verdict_source", "telegram_bulk")
    .eq("verdict_at", skippedAt.toISOString())
    .select("id");

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []).length;
}
