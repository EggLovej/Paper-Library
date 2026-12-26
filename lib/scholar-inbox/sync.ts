import { ExternalRequestError } from "../external-request.ts";
import { redactSensitiveText } from "../redact.ts";
import {
  ScholarInboxLoginError,
  type PaperToFind,
  type ScholarInboxClient,
  type ScholarInboxRating,
} from "./client.ts";
import type { ScholarInboxSyncMode } from "./config.ts";

// Sends the ratings whose time has come to Scholar Inbox. The rules live
// here and touch nothing themselves: the database, Scholar Inbox and
// Telegram are handed in, so the tests can run them against stand-ins.
//
// A verdict never waits for any of this. The database notes the rating a
// verdict asks for; this runs later, from the worker.

// Failed requests in a row after which sending stops until the owner
// resumes it.
export const MAX_CONSECUTIVE_FAILURES = 5;

// How long a paper is looked for, and a failing rating is tried again.
export const GIVE_UP_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

// Ratings handled in one run.
export const SYNC_BATCH_SIZE = 10;

// The longest one rating may take: looking the paper up and rating it, each
// a request of up to fifteen seconds, and the database writes around them.
export const WORST_CASE_RATING_MS = 35_000;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

// A paper that Scholar Inbox does not know yet is usually one it has not
// indexed yet, so the next looks are hours apart.
const LOOKUP_DELAYS_MS = [HOUR_MS, 6 * HOUR_MS, 12 * HOUR_MS];
const SEND_DELAYS_MS = [5 * MINUTE_MS, 30 * MINUTE_MS, 2 * HOUR_MS, 6 * HOUR_MS];

export type SyncStatus =
  | "waiting"
  | "synced"
  | "logged"
  | "off"
  | "not_found"
  | "failed";

// A rating that was handed out to be sent.
export type ClaimedRating = {
  paperId: string;
  wantedRating: ScholarInboxRating;
  // Names the decision. The store leaves a row alone whose decision has
  // changed since it was handed out.
  wantedAt: string;
  scholarPaperId: string | null;
  attempts: number;
  firstAttemptAt: string | null;
  // Null when the paper was deleted in the meantime.
  paper: PaperToFind | null;
};

export type ScholarInboxSyncState = {
  pausedAt: string | null;
  pauseReason: string | null;
  consecutiveFailures: number;
};

export const INITIAL_SYNC_STATE: ScholarInboxSyncState = {
  pausedAt: null,
  pauseReason: null,
  consecutiveFailures: 0,
};

export type SyncEvent = {
  action:
    | "scholar_inbox_rating_sent"
    | "scholar_inbox_rating_dry_run"
    | "scholar_inbox_paper_not_found"
    | "scholar_inbox_rating_failed"
    | "scholar_inbox_sync_paused";
  paperId?: string;
  metadata: Record<string, unknown>;
};

export type ScholarInboxSyncStore = {
  loadState(): Promise<ScholarInboxSyncState>;
  saveState(state: ScholarInboxSyncState): Promise<void>;
  // Sync is off: marks the ratings whose time has come as not sent. Returns
  // how many.
  settleDueWhileOff(now: Date): Promise<number>;
  claimDue(limit: number): Promise<ClaimedRating[]>;
  recordSent(
    rating: ClaimedRating,
    scholarPaperId: string,
  ): Promise<void>;
  // A dry run: what would have been sent is on record, nothing was sent.
  recordLogged(
    rating: ClaimedRating,
    scholarPaperId: string | null,
  ): Promise<void>;
  recordNotFound(rating: ClaimedRating): Promise<void>;
  recordFailed(rating: ClaimedRating, error: string): Promise<void>;
  retryLater(
    rating: ClaimedRating,
    at: Date,
    error: string | null,
    scholarPaperId: string | null,
  ): Promise<void>;
  log(event: SyncEvent): Promise<void>;
};

export type SyncOutcome = {
  mode: ScholarInboxSyncMode;
  paused: boolean;
  // Ratings that came due while sync was off.
  setAside: number;
  sent: number;
  logged: number;
  notFound: number;
  failed: number;
  retried: number;
};

type SyncOptions = {
  mode: ScholarInboxSyncMode;
  store: ScholarInboxSyncStore;
  // Null when no login key is configured.
  client: ScholarInboxClient | null;
  // Values that must never appear in a stored error.
  secrets?: string[];
  // Tells the owner once that sending has stopped.
  notifyOwner?(text: string): Promise<void>;
  now?: () => Date;
  // When the platform ends this invocation.
  deadlineMs?: number;
  limit?: number;
};

function delayFor(delays: number[], attempts: number) {
  return delays[Math.min(Math.max(attempts, 0), delays.length - 1)];
}

function hasGivenUp(rating: ClaimedRating, now: Date) {
  return (
    rating.firstAttemptAt !== null &&
    now.getTime() - new Date(rating.firstAttemptAt).getTime() >= GIVE_UP_AFTER_MS
  );
}

function errorText(error: unknown, secrets: string[]) {
  const message =
    error instanceof Error && error.message
      ? error.message
      : "Scholar Inbox could not be reached.";

  return redactSensitiveText(message, secrets);
}

export async function syncScholarInboxRatings({
  mode,
  store,
  client,
  secrets = [],
  notifyOwner,
  now = () => new Date(),
  deadlineMs = Number.POSITIVE_INFINITY,
  limit = SYNC_BATCH_SIZE,
}: SyncOptions): Promise<SyncOutcome> {
  const outcome: SyncOutcome = {
    mode,
    paused: false,
    setAside: 0,
    sent: 0,
    logged: 0,
    notFound: 0,
    failed: 0,
    retried: 0,
  };

  if (mode === "off") {
    outcome.setAside = await store.settleDueWhileOff(now());

    return outcome;
  }

  const state = await store.loadState();

  if (state.pausedAt !== null) {
    outcome.paused = true;

    return outcome;
  }

  const claimed = await store.claimDue(limit);

  if (claimed.length === 0) {
    return outcome;
  }

  let failures = state.consecutiveFailures;

  // Stops sending until the owner resumes it. The ratings that were handed
  // out stay queued and go out after that.
  async function pause(reason: string) {
    outcome.paused = true;

    await store.saveState({
      pausedAt: now().toISOString(),
      pauseReason: reason,
      consecutiveFailures: failures,
    });
    await store.log({
      action: "scholar_inbox_sync_paused",
      metadata: { reason, consecutiveFailures: failures },
    });

    if (notifyOwner) {
      await notifyOwner(
        `Sending ratings to Scholar Inbox has stopped: ${reason} Your verdicts are kept and go out once you resume it in the app.`,
      ).catch((error: unknown) => {
        console.warn("The owner could not be told that Scholar Inbox sync paused", {
          error: errorText(error, secrets),
        });
      });
    }
  }

  if (mode === "on" && client === null) {
    await pause("No Scholar Inbox login key is set.");

    return outcome;
  }

  for (const rating of claimed) {
    if (now().getTime() + WORST_CASE_RATING_MS > deadlineMs) {
      // No time left in this invocation. What was handed out comes due
      // again by itself.
      break;
    }

    if (rating.paper === null) {
      continue;
    }

    // Kept outside the try: a number that was just looked up is remembered
    // even when the request after it fails.
    let scholarPaperId =
      rating.scholarPaperId ?? client?.knownPaperId(rating.paper) ?? null;

    try {
      if (scholarPaperId === null && client !== null) {
        scholarPaperId = await client.findPaperId(rating.paper);
        // Scholar Inbox answered. A number that needed no request (above)
        // says nothing about whether it can be reached.
        failures = 0;

        if (scholarPaperId === null) {
          if (hasGivenUp(rating, now())) {
            await store.recordNotFound(rating);
            await store.log({
              action: "scholar_inbox_paper_not_found",
              paperId: rating.paperId,
              metadata: { arxivId: rating.paper.arxivId },
            });
            outcome.notFound += 1;
          } else {
            await store.retryLater(
              rating,
              new Date(
                now().getTime() + delayFor(LOOKUP_DELAYS_MS, rating.attempts),
              ),
              null,
              null,
            );
            outcome.retried += 1;
          }

          continue;
        }
      }

      if (mode === "dry_run" || client === null || scholarPaperId === null) {
        await store.recordLogged(rating, scholarPaperId);
        await store.log({
          action: "scholar_inbox_rating_dry_run",
          paperId: rating.paperId,
          metadata: {
            arxivId: rating.paper.arxivId,
            rating: rating.wantedRating,
            scholarPaperId,
            lookedUp: client !== null,
          },
        });
        outcome.logged += 1;

        continue;
      }

      await client.sendRating(scholarPaperId, rating.wantedRating);
      failures = 0;
      await store.recordSent(rating, scholarPaperId);
      await store.log({
        action: "scholar_inbox_rating_sent",
        paperId: rating.paperId,
        metadata: {
          arxivId: rating.paper.arxivId,
          rating: rating.wantedRating,
          scholarPaperId,
        },
      });
      outcome.sent += 1;
    } catch (error) {
      const message = errorText(error, secrets);
      const retryable =
        !(error instanceof ExternalRequestError) || error.retryable;

      failures += 1;

      if (error instanceof ScholarInboxLoginError) {
        await pause(message);

        return outcome;
      }

      if (retryable && !hasGivenUp(rating, now())) {
        await store.retryLater(
          rating,
          new Date(now().getTime() + delayFor(SEND_DELAYS_MS, rating.attempts)),
          message,
          scholarPaperId,
        );
        outcome.retried += 1;
      } else {
        await store.recordFailed(rating, message);
        await store.log({
          action: "scholar_inbox_rating_failed",
          paperId: rating.paperId,
          metadata: { arxivId: rating.paper.arxivId, error: message },
        });
        outcome.failed += 1;
      }

      if (failures >= MAX_CONSECUTIVE_FAILURES) {
        await pause(`${failures} requests in a row failed. The last error: ${message}`);

        return outcome;
      }
    }
  }

  if (failures !== state.consecutiveFailures) {
    await store.saveState({ ...state, consecutiveFailures: failures });
  }

  return outcome;
}
