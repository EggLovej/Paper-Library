import type { ScholarInboxRating } from "./client.ts";
import type { SyncStatus } from "./sync.ts";

// What the owner sees about one paper's rating at Scholar Inbox, and the
// words for it. Used by the server and by the screens, so nothing in here
// touches the database or the network.

export type PaperSyncInfo = {
  status: SyncStatus;
  wanted_rating: ScholarInboxRating;
  sent_rating: ScholarInboxRating | null;
  send_after: string | null;
  sent_at: string | null;
  attempts: number;
  last_error: string | null;
  updated_at: string;
};

export type PaperSyncLabel = {
  label: string;
  tone: "good" | "neutral" | "bad";
  detail: string;
};

export function describeRating(rating: ScholarInboxRating) {
  return rating === 1
    ? "a thumbs-up"
    : rating === -1
      ? "a thumbs-down"
      : "the removal of the rating";
}

// The chip for a paper, or null when there is nothing to say: no verdict was
// ever on its way to Scholar Inbox.
export function describePaperSync(
  info: PaperSyncInfo,
  now: Date,
): PaperSyncLabel | null {
  const wanted = describeRating(info.wanted_rating);

  if (info.status === "synced") {
    if (info.sent_rating === null) {
      return null;
    }

    return {
      label: "Synced",
      tone: "good",
      detail:
        info.sent_rating === 0
          ? "The rating at Scholar Inbox was removed."
          : `Scholar Inbox has ${describeRating(info.sent_rating)}.`,
    };
  }

  if (info.status === "waiting") {
    if (info.attempts > 0) {
      return info.last_error
        ? {
            label: "Trying again",
            tone: "neutral",
            detail: `Sending ${wanted} failed and is tried again. ${info.last_error}`,
          }
        : {
            label: "Looking up",
            tone: "neutral",
            detail:
              "Scholar Inbox does not list this paper yet. It is looked for again for a week.",
          };
    }

    const minutes = info.send_after
      ? Math.ceil((new Date(info.send_after).getTime() - now.getTime()) / 60_000)
      : 0;

    return {
      label: minutes > 0 ? `Sends in ${minutes} min` : "Sending",
      tone: "neutral",
      detail: `Scholar Inbox gets ${wanted}. Until then the verdict can be taken back without a trace.`,
    };
  }

  if (info.status === "logged") {
    return {
      label: "Dry run",
      tone: "neutral",
      detail: `Would have sent ${wanted}. Nothing was sent.`,
    };
  }

  if (info.status === "off") {
    return {
      label: "Sync off",
      tone: "neutral",
      detail: "This verdict came due while sync was off. Nothing was sent.",
    };
  }

  if (info.status === "not_found") {
    return {
      label: "Not found",
      tone: "bad",
      detail: "Scholar Inbox does not know this paper, so it was not rated there.",
    };
  }

  return {
    label: "Failed",
    tone: "bad",
    detail: info.last_error ?? "Scholar Inbox refused the rating.",
  };
}
