import { logSystemAuditEvent } from "../auth/audit";
import type { Json } from "../supabase/database.types";
import type { SupabaseServerClient } from "../supabase/server";
import type { ScholarInboxRating } from "./client";
import type { PaperSyncInfo } from "./status";
import {
  INITIAL_SYNC_STATE,
  type ClaimedRating,
  type ScholarInboxSyncState,
  type ScholarInboxSyncStore,
  type SyncStatus,
} from "./sync";

// What the sync reads from the database and writes there.

const SETTINGS_KEY = "scholar_inbox";

const SYNC_STATUSES: readonly SyncStatus[] = [
  "waiting",
  "synced",
  "logged",
  "off",
  "not_found",
  "failed",
];

function toRating(value: unknown): ScholarInboxRating {
  return value === 1 ? 1 : value === -1 ? -1 : 0;
}

function toStatus(value: unknown): SyncStatus {
  return SYNC_STATUSES.find((status) => status === value) ?? "waiting";
}

function toSyncState(value: unknown): ScholarInboxSyncState {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return INITIAL_SYNC_STATE;
  }

  const stored = value as Record<string, unknown>;

  return {
    pausedAt: typeof stored.pausedAt === "string" ? stored.pausedAt : null,
    pauseReason:
      typeof stored.pauseReason === "string" ? stored.pauseReason : null,
    consecutiveFailures:
      typeof stored.consecutiveFailures === "number" &&
      Number.isInteger(stored.consecutiveFailures) &&
      stored.consecutiveFailures > 0
        ? stored.consecutiveFailures
        : 0,
  };
}

export async function loadSyncState(supabase: SupabaseServerClient) {
  const { data, error } = await supabase
    .from("app_settings")
    .select("value")
    .eq("key", SETTINGS_KEY)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return toSyncState(data?.value);
}

// The database reads pausedAt from this entry to decide whether a rating
// whose time has come wakes the worker (scholar_inbox_sync_is_paused).
export async function saveSyncState(
  supabase: SupabaseServerClient,
  state: ScholarInboxSyncState,
  now = new Date(),
) {
  const { error } = await supabase.from("app_settings").upsert({
    key: SETTINGS_KEY,
    value: state satisfies Record<string, Json>,
    updated_at: now.toISOString(),
  });

  if (error) {
    throw new Error(error.message);
  }
}

export function createSyncStore(
  supabase: SupabaseServerClient,
): ScholarInboxSyncStore {
  // Settles a rating that was handed out, unless the owner has decided again
  // since: then the row already describes the newer decision.
  async function settle(
    rating: ClaimedRating,
    columns: {
      status?: SyncStatus;
      send_after: string | null;
      attempts?: number;
      first_attempt_at?: string | null;
      last_error: string | null;
      scholar_paper_id?: string;
    },
  ) {
    const { error } = await supabase
      .from("scholar_inbox_sync")
      .update({ ...columns, updated_at: new Date().toISOString() })
      .eq("paper_id", rating.paperId)
      .eq("wanted_at", rating.wantedAt)
      .eq("status", "waiting");

    if (error) {
      throw new Error(error.message);
    }
  }

  return {
    loadState: () => loadSyncState(supabase),
    saveState: (state) => saveSyncState(supabase, state),

    async settleDueWhileOff(now) {
      const { data, error } = await supabase
        .from("scholar_inbox_sync")
        .update({
          status: "off",
          send_after: null,
          updated_at: now.toISOString(),
        })
        .eq("status", "waiting")
        .lte("send_after", now.toISOString())
        .select("paper_id");

      if (error) {
        throw new Error(error.message);
      }

      return (data ?? []).length;
    },

    async claimDue(limit) {
      const { data: rows, error } = await supabase.rpc(
        "claim_scholar_inbox_ratings",
        { p_limit: limit },
      );

      if (error) {
        throw new Error(error.message);
      }

      if (!rows || rows.length === 0) {
        return [];
      }

      const { data: papers, error: papersError } = await supabase
        .from("papers")
        .select("id, arxiv_id, title, source_paper_id")
        .in(
          "id",
          rows.map((row) => row.paper_id),
        );

      if (papersError) {
        throw new Error(papersError.message);
      }

      const paperById = new Map((papers ?? []).map((paper) => [paper.id, paper]));

      return rows.map((row) => {
        const paper = paperById.get(row.paper_id);

        return {
          paperId: row.paper_id,
          wantedRating: toRating(row.wanted_rating),
          wantedAt: row.wanted_at,
          scholarPaperId: row.scholar_paper_id,
          attempts: row.attempts,
          firstAttemptAt: row.first_attempt_at,
          paper: paper
            ? {
                arxivId: paper.arxiv_id,
                title: paper.title,
                sourcePaperId: paper.source_paper_id,
              }
            : // A tossed paper is deleted. Its row carries what finds it.
              row.tossed_at !== null && row.arxiv_id !== null
              ? {
                  arxivId: row.arxiv_id,
                  title: row.title,
                  sourcePaperId: row.source_paper_id,
                }
              : null,
        };
      });
    },

    async recordSent(rating, scholarPaperId) {
      const { error } = await supabase.rpc("record_scholar_inbox_rating_sent", {
        p_paper_id: rating.paperId,
        p_rating: rating.wantedRating,
        p_scholar_paper_id: scholarPaperId,
      });

      if (error) {
        throw new Error(error.message);
      }
    },

    recordLogged: (rating, scholarPaperId) =>
      settle(rating, {
        status: "logged",
        send_after: null,
        attempts: 0,
        first_attempt_at: null,
        last_error: null,
        ...(scholarPaperId ? { scholar_paper_id: scholarPaperId } : {}),
      }),

    recordNotFound: (rating) =>
      settle(rating, {
        status: "not_found",
        send_after: null,
        last_error: null,
      }),

    recordFailed: (rating, error) =>
      settle(rating, {
        status: "failed",
        send_after: null,
        last_error: error,
      }),

    retryLater: (rating, at, error, scholarPaperId) =>
      settle(rating, {
        send_after: at.toISOString(),
        attempts: rating.attempts + 1,
        first_attempt_at: rating.firstAttemptAt ?? new Date().toISOString(),
        last_error: error,
        ...(scholarPaperId ? { scholar_paper_id: scholarPaperId } : {}),
      }),

    async log(event) {
      await logSystemAuditEvent(supabase, {
        action: event.action,
        resourceType: event.paperId ? "paper" : "scholar_inbox_sync",
        resourceId: event.paperId,
        metadata: event.metadata,
      });
    },
  };
}

const PAPER_SYNC_COLUMNS =
  "paper_id, status, wanted_rating, sent_rating, send_after, sent_at, attempts, last_error, updated_at";

type SyncRowForPaper = {
  paper_id: string;
  status: string;
  wanted_rating: number;
  sent_rating: number | null;
  send_after: string | null;
  sent_at: string | null;
  attempts: number;
  last_error: string | null;
  updated_at: string;
};

function toPaperSyncInfo(row: SyncRowForPaper): PaperSyncInfo {
  return {
    status: toStatus(row.status),
    wanted_rating: toRating(row.wanted_rating),
    sent_rating: row.sent_rating === null ? null : toRating(row.sent_rating),
    send_after: row.send_after,
    sent_at: row.sent_at,
    attempts: row.attempts,
    last_error: row.last_error,
    updated_at: row.updated_at,
  };
}

// One paper's rating, or null when no verdict of it was ever on its way.
export async function loadPaperSync(
  supabase: SupabaseServerClient,
  paperId: string,
) {
  const { data, error } = await supabase
    .from("scholar_inbox_sync")
    .select(PAPER_SYNC_COLUMNS)
    .eq("paper_id", paperId)
    .maybeSingle<SyncRowForPaper>();

  if (error) {
    throw new Error(error.message);
  }

  return data ? toPaperSyncInfo(data) : null;
}

export async function loadSyncByPaper(supabase: SupabaseServerClient) {
  const { data, error } = await supabase
    .from("scholar_inbox_sync")
    .select(PAPER_SYNC_COLUMNS)
    .returns<SyncRowForPaper[]>();

  if (error) {
    throw new Error(error.message);
  }

  return new Map(
    (data ?? []).map((row) => [row.paper_id, toPaperSyncInfo(row)]),
  );
}

export type SyncOverview = {
  pausedAt: string | null;
  pauseReason: string | null;
  counts: Record<SyncStatus, number>;
  // Verdicts given for a single paper that Scholar Inbox was never sent: the
  // ones the button queues.
  unsent: number;
  // Those of them that are older than the sync and were never queued at all.
  older: number;
  recent: Array<
    PaperSyncInfo & {
      paper_id: string;
      arxiv_id: string;
      title: string | null;
      // The paper was tossed: it is deleted, and only its rating is left.
      tossed: boolean;
    }
  >;
};

type SyncRowForOverview = SyncRowForPaper & {
  tossed_at: string | null;
  arxiv_id: string | null;
  title: string | null;
};

const RECENT_RATINGS = 20;

export async function loadSyncOverview(
  supabase: SupabaseServerClient,
): Promise<SyncOverview> {
  const [state, ratings, decided] = await Promise.all([
    loadSyncState(supabase),
    supabase
      .from("scholar_inbox_sync")
      .select(`${PAPER_SYNC_COLUMNS}, tossed_at, arxiv_id, title`)
      .returns<SyncRowForOverview[]>(),
    supabase
      .from("papers")
      .select("id, arxiv_id, title, verdict_source")
      .not("verdict", "is", null),
  ]);

  if (ratings.error) {
    throw new Error(ratings.error.message);
  }

  if (decided.error) {
    throw new Error(decided.error.message);
  }

  const syncByPaper = new Map(
    (ratings.data ?? []).map((row) => [row.paper_id, toPaperSyncInfo(row)]),
  );
  // Tossed papers are deleted: what is shown of them comes from their rating.
  const tossedPapers = new Map(
    (ratings.data ?? []).flatMap((row) =>
      row.tossed_at !== null && row.arxiv_id !== null
        ? [[row.paper_id, { arxiv_id: row.arxiv_id, title: row.title }] as const]
        : [],
    ),
  );

  const counts: Record<SyncStatus, number> = {
    waiting: 0,
    synced: 0,
    logged: 0,
    off: 0,
    not_found: 0,
    failed: 0,
  };

  for (const info of syncByPaper.values()) {
    // A row with nothing to send and nothing sent is not worth counting.
    if (info.status !== "synced" || info.sent_rating !== null) {
      counts[info.status] += 1;
    }
  }

  // The same rule as queue_unsent_scholar_inbox_ratings in the database:
  // verdicts from before the sync, and what a dry run or a switched-off sync
  // only recorded.
  const older = (decided.data ?? []).filter(
    (paper) =>
      paper.verdict_source !== "telegram_bulk" && !syncByPaper.has(paper.id),
  ).length;
  const recorded = [...syncByPaper.values()].filter(
    (info) =>
      (info.status === "logged" || info.status === "off") &&
      info.wanted_rating !== (info.sent_rating ?? 0),
  ).length;
  const unsent = older + recorded;

  const recentIds = [...syncByPaper.entries()]
    .filter(([, info]) => info.status !== "synced" || info.sent_rating !== null)
    .sort(([, a], [, b]) => b.updated_at.localeCompare(a.updated_at))
    .slice(0, RECENT_RATINGS)
    .map(([paperId]) => paperId);
  const titles = new Map<string, { arxiv_id: string; title: string | null }>();

  if (recentIds.length > 0) {
    const { data, error } = await supabase
      .from("papers")
      .select("id, arxiv_id, title")
      .in("id", recentIds);

    if (error) {
      throw new Error(error.message);
    }

    for (const paper of data ?? []) {
      titles.set(paper.id, { arxiv_id: paper.arxiv_id, title: paper.title });
    }
  }

  return {
    pausedAt: state.pausedAt,
    pauseReason: state.pauseReason,
    counts,
    unsent,
    older,
    recent: recentIds.flatMap((paperId) => {
      const info = syncByPaper.get(paperId);
      const kept = titles.get(paperId);
      const paper = kept ?? tossedPapers.get(paperId);

      return info && paper
        ? [{ ...info, paper_id: paperId, ...paper, tossed: !kept }]
        : [];
    }),
  };
}

// The button: queues every verdict Scholar Inbox was never sent.
export async function queueUnsentRatings(supabase: SupabaseServerClient) {
  const { data, error } = await supabase.rpc(
    "queue_unsent_scholar_inbox_ratings",
  );

  if (error) {
    throw new Error(error.message);
  }

  return data ?? 0;
}

// Tries a paper again that Scholar Inbox did not know or whose rating it
// refused. Answers whether there was such a paper.
export async function retryRating(
  supabase: SupabaseServerClient,
  paperId: string,
  now = new Date(),
) {
  const { data, error } = await supabase
    .from("scholar_inbox_sync")
    .update({
      status: "waiting",
      send_after: now.toISOString(),
      attempts: 0,
      first_attempt_at: null,
      last_error: null,
      updated_at: now.toISOString(),
    })
    .eq("paper_id", paperId)
    .in("status", ["not_found", "failed"])
    .select("paper_id");

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []).length > 0;
}

export async function resumeSync(supabase: SupabaseServerClient) {
  await saveSyncState(supabase, INITIAL_SYNC_STATE);
}
