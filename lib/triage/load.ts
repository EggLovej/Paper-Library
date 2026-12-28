import type { SupabaseServerClient } from "../supabase/server.ts";
import { waitingFilter } from "../verdicts.ts";
import {
  toPaperDetails,
  toTriageCard,
  type PaperDetails,
  type TriageCard,
} from "./cards.ts";

// Everything here returns the owner's private view of the library, so it is
// only called once the session has been checked.

// The papers that wait for a decision: the one that matters most first and,
// among equals, the oldest. The bot's /next uses the same order.
export async function loadTriageCards(
  supabase: SupabaseServerClient,
  now = new Date(),
): Promise<TriageCard[]> {
  const { data, error } = await supabase
    .from("papers")
    .select(
      "id, arxiv_id, title, authors, relevance_label, relevance_score, relevance, brief",
    )
    .eq("processing_status", "completed")
    .is("verdict", null)
    .or(waitingFilter(now))
    .order("relevance_score", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: true });

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []).map(toTriageCard);
}

// "toRead" is what the owner saved and has not marked as read yet.
export type ShellCounts = { waiting: number; toRead: number };

// The numbers next to the tabs.
export async function loadShellCounts(
  supabase: SupabaseServerClient,
  now = new Date(),
): Promise<ShellCounts> {
  const [waiting, toRead] = await Promise.all([
    supabase
      .from("papers")
      .select("id", { count: "exact", head: true })
      .eq("processing_status", "completed")
      .is("verdict", null)
      .or(waitingFilter(now)),
    supabase
      .from("papers")
      .select("id", { count: "exact", head: true })
      .eq("verdict", "save")
      .is("read_at", null),
  ]);
  const error = waiting.error ?? toRead.error;

  if (error) {
    throw new Error(error.message);
  }

  return { waiting: waiting.count ?? 0, toRead: toRead.count ?? 0 };
}

// The rest of a paper's brief, or null when there is no such paper.
export async function loadPaperDetails(
  supabase: SupabaseServerClient,
  paperId: string,
): Promise<PaperDetails | null> {
  const { data, error } = await supabase
    .from("papers")
    .select("arxiv_id, brief")
    .eq("id", paperId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return data ? toPaperDetails(data.arxiv_id, data.brief) : null;
}
