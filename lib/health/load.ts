import type { SupabaseServerClient } from "../supabase/server.ts";

// Whether papers are coming in and being read: the few numbers that say so,
// for the small panel in Settings. Only called for the signed-in owner.

export type Health = {
  // Jobs waiting in the queue, and being worked on right now.
  queued: number;
  running: number;
  // Papers whose reading failed for good, the latest first.
  failedPapers: Array<{ arxivId: string; title: string }>;
  failedPaperCount: number;
  lastRunAt: string | null;
  lastDigest: { at: string; failed: boolean } | null;
  // Digest emails that could not be taken in during the last 30 days.
  failedDigests: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const SHOWN_FAILED_PAPERS = 5;

export async function loadHealth(
  supabase: SupabaseServerClient,
  now = new Date(),
): Promise<Health> {
  const since = new Date(now.getTime() - 30 * DAY_MS).toISOString();
  const [queued, running, failed, lastRun, lastDigest, failedDigests] =
    await Promise.all([
      supabase
        .from("paper_processing_jobs")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending"),
      supabase
        .from("paper_processing_jobs")
        .select("id", { count: "exact", head: true })
        .eq("status", "processing"),
      supabase
        .from("papers")
        .select("arxiv_id, title", { count: "exact" })
        .in("processing_status", ["failed", "refused"])
        .order("updated_at", { ascending: false })
        .limit(SHOWN_FAILED_PAPERS),
      supabase
        .from("admin_audit_events")
        .select("created_at")
        .eq("action", "processing_queue_run")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("gmail_ingested_messages")
        .select("created_at, status")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("gmail_ingested_messages")
        .select("id", { count: "exact", head: true })
        .eq("status", "failed")
        .gte("created_at", since),
    ]);
  const error =
    queued.error ??
    running.error ??
    failed.error ??
    lastRun.error ??
    lastDigest.error ??
    failedDigests.error;

  if (error) {
    throw new Error(error.message);
  }

  return {
    queued: queued.count ?? 0,
    running: running.count ?? 0,
    failedPapers: (failed.data ?? []).map((paper) => ({
      arxivId: paper.arxiv_id,
      title: paper.title?.trim() || `arXiv ${paper.arxiv_id}`,
    })),
    failedPaperCount: failed.count ?? 0,
    lastRunAt: lastRun.data?.created_at ?? null,
    lastDigest: lastDigest.data
      ? {
          at: lastDigest.data.created_at,
          failed: lastDigest.data.status === "failed",
        }
      : null,
    failedDigests: failedDigests.count ?? 0,
  };
}
