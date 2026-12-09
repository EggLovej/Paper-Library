import { getAppBaseUrl } from "../app-url";
import { logSystemAuditEvent } from "../auth/audit";
import { getErrorMessage } from "../errors";
import { ExternalRequestError } from "../external-request";
import { PermanentPaperProcessingError } from "../paper-processing-errors";
import type { SupabaseServerClient } from "../supabase/server";
import { waitingFilter } from "../verdicts";
import {
  createTelegramClient,
  getTelegramToken,
  type TelegramClient,
} from "./client";
import {
  loadTelegramConnection,
  type TelegramConnection,
} from "./connection";
import type { StoredPaper } from "./handlers";
import { isQuietHour } from "./quiet-hours";
import { renderCard, renderLikelySkips, renderPaper } from "./render";
import {
  CARD_COLUMNS,
  loadCardPaper,
  markPapersListed,
  rememberTelegramCard,
} from "./store";

// What the app sends to Telegram on its own: the card of a paper that has
// just been read, and once a day the list of papers Claude would skip.

export type TelegramTarget = {
  telegram: TelegramClient;
  chatId: number;
  baseUrl: string;
  connection: TelegramConnection;
};

// The owner's chat and a client to reach it, or null while Telegram is not
// set up or no chat is connected.
export async function getTelegramTarget(
  supabase: SupabaseServerClient,
): Promise<TelegramTarget | null> {
  const token = getTelegramToken();

  if (!token) {
    return null;
  }

  const connection = await loadTelegramConnection(supabase);

  if (connection.chatId === null) {
    return null;
  }

  return {
    telegram: createTelegramClient(token),
    chatId: connection.chatId,
    baseUrl: connection.appUrl ?? getAppBaseUrl(),
    connection,
  };
}

// True when Telegram itself turned a message down and would do so again:
// a wrong token, a chat that blocked the bot, text it cannot read.
export function isTelegramRefusal(error: unknown) {
  return (
    error instanceof ExternalRequestError &&
    error.service === "telegram" &&
    !error.retryable
  );
}

export type AnnounceResult =
  // A card was sent.
  | "sent"
  // The paper was announced before.
  | "already_sent"
  // Claude would skip it: it goes into the day's list instead.
  | "listed_later"
  // The owner skipped it before it was read.
  | "skipped"
  // No chat is connected, so nothing could be sent.
  | "not_connected";

// Sends the card of a paper that has just been read.
export async function announcePaper(
  supabase: SupabaseServerClient,
  paperId: string,
  now = new Date(),
): Promise<AnnounceResult> {
  const target = await getTelegramTarget(supabase);

  if (!target) {
    return "not_connected";
  }

  const { data: paper, error } = await supabase
    .from("papers")
    .select(`${CARD_COLUMNS}, telegram_sent_at`)
    .eq("id", paperId)
    .maybeSingle<StoredPaper & { telegram_sent_at: string | null }>();

  if (error) {
    throw new Error(error.message);
  }

  if (!paper) {
    throw new PermanentPaperProcessingError(
      "The card cannot be sent: the paper no longer exists.",
    );
  }

  if (paper.telegram_sent_at) {
    // An earlier attempt sent it and stopped before the step was recorded.
    return "already_sent";
  }

  if (paper.verdict === "skip") {
    return "skipped";
  }

  if (paper.verdict === null && paper.relevance_label === "skip") {
    return "listed_later";
  }

  const messageId = await target.telegram.sendMessage(
    target.chatId,
    renderCard(paper, { baseUrl: target.baseUrl, now }),
    { silent: isQuietHour(now) },
  );

  await rememberTelegramCard(supabase, paperId, messageId, now);
  await logSystemAuditEvent(supabase, {
    action: "paper_telegram_card_sent",
    resourceType: "paper",
    resourceId: paperId,
    metadata: { source: "queue_runner", arxivId: paper.arxiv_id },
  });

  return "sent";
}

// Brings a paper's card in Telegram up to date after a decision made
// elsewhere. A card that cannot be updated never stands in the way of the
// decision itself.
export async function refreshTelegramCard(
  supabase: SupabaseServerClient,
  paperId: string,
  now = new Date(),
) {
  try {
    const target = await getTelegramTarget(supabase);

    if (!target) {
      return;
    }

    const { data: card, error } = await supabase
      .from("papers")
      .select("telegram_message_id")
      .eq("id", paperId)
      .maybeSingle();

    if (error) {
      throw new Error(error.message);
    }

    const paper = card?.telegram_message_id
      ? await loadCardPaper(supabase, paperId)
      : null;

    if (!card?.telegram_message_id || !paper) {
      return;
    }

    await target.telegram.editMessage(
      target.chatId,
      card.telegram_message_id,
      renderPaper(paper, { baseUrl: target.baseUrl, now }),
    );
  } catch (error) {
    console.warn("A paper's Telegram card could not be updated", {
      paperId,
      error: getErrorMessage(error, "Unknown error."),
    });
  }
}

// Once a day: the papers Claude would skip that arrived since the chat was
// connected and have not been listed yet, in one message. Older papers only
// come up when the owner asks for them.
export async function sendDailyLikelySkips(
  supabase: SupabaseServerClient,
  now = new Date(),
) {
  const target = await getTelegramTarget(supabase);

  if (!target) {
    return { status: "not_connected" as const, count: 0 };
  }

  let query = supabase
    .from("papers")
    .select(CARD_COLUMNS)
    .eq("processing_status", "completed")
    .eq("relevance_label", "skip")
    .is("verdict", null)
    .is("rating", null)
    .is("telegram_sent_at", null)
    .or(waitingFilter(now));

  if (target.connection.pairedAt) {
    query = query.gt("created_at", target.connection.pairedAt);
  }

  const { data, error } = await query
    .order("created_at", { ascending: true })
    .limit(200)
    .returns<StoredPaper[]>();

  if (error) {
    throw new Error(error.message);
  }

  const papers = data ?? [];

  if (papers.length === 0) {
    return { status: "nothing_new" as const, count: 0 };
  }

  // A list names as many papers as fit into one message. The rest stay
  // unmarked and come with tomorrow's.
  const { message, listed } = renderLikelySkips(papers, {
    baseUrl: target.baseUrl,
    listedAt: now,
  });
  const paperIds = listed.map((paper) => paper.id);

  // The papers are marked first: "Skip all" finds them by this mark.
  await markPapersListed(supabase, paperIds, now);

  try {
    await target.telegram.sendMessage(target.chatId, message, {
      silent: isQuietHour(now),
    });
  } catch (sendError) {
    // Not sent, so they are listed with tomorrow's.
    await markPapersListed(supabase, paperIds, null);
    throw sendError;
  }

  await logSystemAuditEvent(supabase, {
    action: "telegram_likely_skips_sent",
    metadata: { count: listed.length, waiting: papers.length },
  });

  return { status: "sent" as const, count: listed.length };
}

// Updates Telegram delivered more than a week ago are no longer needed to
// recognise a second delivery.
export async function forgetOldTelegramUpdates(
  supabase: SupabaseServerClient,
  now = new Date(),
) {
  const { error } = await supabase
    .from("telegram_updates")
    .delete()
    .lt(
      "received_at",
      new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString(),
    );

  if (error) {
    throw new Error(error.message);
  }
}
