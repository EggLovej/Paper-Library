import { logSystemAuditEvent } from "../auth/audit";
import type { SupabaseServerClient } from "../supabase/server";
import {
  setVerdict,
  skipListedPapers,
  undoSkippedList,
  waitingFilter,
} from "../verdicts";
import type { AddedPaper, BotStore, StoredPaper } from "./handlers";
import type { LibraryCounts } from "./render";

// The bot's view of the library: what it reads from the database and what it
// writes there.

export const CARD_COLUMNS =
  "id, arxiv_id, title, authors, brief, relevance, relevance_label, relevance_score, verdict, snoozed_until, processing_status";

// A list names the first few of these and counts the rest.
const MAX_LIKELY_SKIPS = 200;

export async function loadCardPaper(
  supabase: SupabaseServerClient,
  paperId: string,
) {
  const { data, error } = await supabase
    .from("papers")
    .select(CARD_COLUMNS)
    .eq("id", paperId)
    .maybeSingle<StoredPaper>();

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export async function markPapersListed(
  supabase: SupabaseServerClient,
  paperIds: string[],
  listedAt: Date | null,
) {
  const { error } = await supabase
    .from("papers")
    .update({ telegram_sent_at: listedAt ? listedAt.toISOString() : null })
    .in("id", paperIds);

  if (error) {
    throw new Error(error.message);
  }
}

// Remembers the message that shows a paper's card. The time a paper was
// first sent stays as it is: a list of likely skips finds its papers by it,
// and a card asked for later must not take a paper out of its list.
export async function rememberTelegramCard(
  supabase: SupabaseServerClient,
  paperId: string,
  messageId: number,
  sentAt: Date,
) {
  const { error } = await supabase
    .from("papers")
    .update({ telegram_message_id: messageId })
    .eq("id", paperId);

  if (error) {
    throw new Error(error.message);
  }

  const { error: stampError } = await supabase
    .from("papers")
    .update({ telegram_sent_at: sentAt.toISOString() })
    .eq("id", paperId)
    .is("telegram_sent_at", null);

  if (stampError) {
    throw new Error(stampError.message);
  }
}

// Waiting papers: read, not decided, and not put off to a later day.
function waitingPapers(supabase: SupabaseServerClient, now: Date) {
  return supabase
    .from("papers")
    .select(CARD_COLUMNS)
    .eq("processing_status", "completed")
    .is("verdict", null)
    .or(waitingFilter(now));
}

async function countLibrary(
  supabase: SupabaseServerClient,
  now: Date,
): Promise<LibraryCounts> {
  const all = () =>
    supabase.from("papers").select("id", { count: "exact", head: true });
  const waiting = () =>
    all()
      .eq("processing_status", "completed")
      .is("verdict", null)
      .or(waitingFilter(now));
  const answers = await Promise.all([
    waiting(),
    waiting().eq("relevance_label", "read"),
    waiting().eq("relevance_label", "skim"),
    waiting().eq("relevance_label", "skip"),
    all().is("verdict", null).gt("snoozed_until", now.toISOString()),
    all().eq("verdict", "save"),
    all().eq("verdict", "skip"),
    all().in("processing_status", ["pending", "processing"]),
  ]);
  const [waitingCount, read, skim, skip, later, saved, skipped, beingRead] =
    answers.map(({ count, error }) => {
      if (error) {
        throw new Error(error.message);
      }

      return count ?? 0;
    });

  return {
    waiting: waitingCount,
    waitingByLabel: { read, skim, skip },
    later,
    saved,
    skipped,
    beingRead,
  };
}

export function createBotStore(
  supabase: SupabaseServerClient,
  options: { addPaper(url: string): Promise<AddedPaper> },
): BotStore {
  return {
    loadPaper: (paperId) => loadCardPaper(supabase, paperId),

    async decide(paperId, action) {
      const paper = await setVerdict(supabase, paperId, action, "telegram");

      if (!paper) {
        return null;
      }

      await logSystemAuditEvent(supabase, {
        action: "paper_verdict_set",
        resourceType: "paper",
        resourceId: paperId,
        metadata: { verdict: action, source: "telegram" },
      });

      return paper;
    },

    async nextWaiting(now) {
      const { data, error } = await waitingPapers(supabase, now)
        .order("relevance_score", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle<StoredPaper>();

      if (error) {
        throw new Error(error.message);
      }

      return data;
    },

    async likelySkips(now) {
      const { data, error } = await waitingPapers(supabase, now)
        .eq("relevance_label", "skip")
        // A paper on the Maybe pile is the owner's to decide, not a list's.
        .is("rating", null)
        .order("created_at", { ascending: true })
        .limit(MAX_LIKELY_SKIPS)
        .returns<StoredPaper[]>();

      if (error) {
        throw new Error(error.message);
      }

      return data ?? [];
    },

    markListed: (paperIds, listedAt) =>
      markPapersListed(supabase, paperIds, listedAt),

    async skipListed(listedAt, now) {
      const count = await skipListedPapers(supabase, listedAt, now);

      if (count > 0) {
        await logSystemAuditEvent(supabase, {
          action: "papers_skipped_together",
          metadata: { count, source: "telegram" },
        });
      }

      return count;
    },

    undoSkippedList: (skippedAt, now) =>
      undoSkippedList(supabase, skippedAt, now),

    counts: (now) => countLibrary(supabase, now),

    rememberCard: (paperId, messageId, sentAt) =>
      rememberTelegramCard(supabase, paperId, messageId, sentAt),

    addPaper: options.addPaper,
  };
}
