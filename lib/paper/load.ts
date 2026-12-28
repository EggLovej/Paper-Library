import { listAnalysisModels, type AnalysisModel } from "../analysis/models.ts";
import {
  RELEVANCE_LABELS,
  type Brief,
  type RelevanceLabel,
} from "../analysis/schema.ts";
import { listAnalysisViews } from "../analysis/views.ts";
import { isArxivId } from "../arxiv.ts";
import {
  describeOwnerStatus,
  type OwnerStatus,
  type PaperSource,
} from "../library/papers.ts";
import { loadPaperSync } from "../scholar-inbox/store.ts";
import type { PaperSyncInfo } from "../scholar-inbox/status.ts";
import type { SupabaseServerClient } from "../supabase/server.ts";
import {
  toBriefView,
  toEarlierSummary,
  toRelevanceView,
  type BriefView,
  type EarlierSummary,
} from "./brief-view.ts";

// One paper, as its page shows it. The public part is read from the public
// view, so a visitor's page cannot contain anything private. The owner's
// part is loaded only when asked for, once the session has been checked.

// What there is to read about a paper: one brief per model that analysed it
// and, for the oldest papers, the summary from before briefs.
export type AnalysisChoice =
  | { kind: "brief"; key: string; label: string; brief: BriefView }
  | { kind: "summary"; key: string; label: string; summary: EarlierSummary };

export type PaperJob = {
  kind: string | null;
  model: string | null;
  status: string;
  attempts: number;
  lastError: string | null;
};

export type PaperOwnerView = {
  status: OwnerStatus;
  snoozedUntil: string | null;
  readAt: string | null;
  label: RelevanceLabel | null;
  score: number | null;
  reason: string | null;
  reasonPlain: string | null;
  related: Array<{ arxivId: string; title: string | null; note: string | null }>;
  source: PaperSource;
  sync: PaperSyncInfo | null;
  savedIdeas: Array<{ id: string; text: string }>;
  // The models that can analyse the paper, and whether an analysis by each
  // would replace one that is there.
  models: Array<AnalysisModel & { replaces: boolean }>;
  processingError: string | null;
  job: PaperJob | null;
};

export type PaperPage = {
  id: string;
  arxivId: string;
  title: string;
  authors: string[];
  tags: string[];
  abstract: string | null;
  addedAt: string | null;
  state: "ready" | "in_progress" | "failed";
  pdfUrl: string;
  abstractUrl: string;
  analyses: AnalysisChoice[];
  owner: PaperOwnerView | null;
};

const PUBLIC_COLUMNS =
  "id, arxiv_id, title, authors, tags, abstract, brief, created_at, processing_status, processing_model, summary_overview, summary_overview_easy, summary_contributions, summary_contributions_easy, summary_prior_work_delta, summary_prior_work_delta_easy";

type PublicRow = {
  id: string | null;
  arxiv_id: string | null;
  title: string | null;
  authors: string[] | null;
  tags: string[] | null;
  abstract: string | null;
  brief: unknown;
  created_at: string | null;
  processing_status: string | null;
  processing_model: string | null;
  summary_overview: string | null;
};

type OwnerRow = {
  verdict: string | null;
  snoozed_until: string | null;
  read_at: string | null;
  relevance: unknown;
  relevance_label: string | null;
  relevance_score: number | null;
  source: string | null;
  processing_status: string | null;
  processing_error: string | null;
};

type JobRow = {
  kind: string | null;
  model: string | null;
  status: string;
  attempts: number;
  last_error: string | null;
};

function cleanList(values: string[] | null) {
  return (values ?? [])
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}

function failIfError(result: { error: { message: string } | null }) {
  if (result.error) {
    throw new Error(result.error.message);
  }
}

async function loadOwnerView(
  supabase: SupabaseServerClient,
  paperId: string,
  analyses: AnalysisChoice[],
  now: Date,
): Promise<PaperOwnerView | null> {
  const [paper, job, ideas, sync] = await Promise.all([
    supabase
      .from("papers")
      .select(
        "verdict, snoozed_until, read_at, relevance, relevance_label, relevance_score, source, processing_status, processing_error",
      )
      .eq("id", paperId)
      .maybeSingle<OwnerRow>(),
    supabase
      .from("paper_processing_jobs")
      .select("kind, model, status, attempts, last_error")
      .eq("paper_id", paperId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<JobRow>(),
    supabase
      .from("saved_project_ideas")
      .select("id, idea_text")
      .eq("paper_id", paperId)
      .order("created_at"),
    // How the verdict stands at Scholar Inbox is shown next to it; the page
    // does not depend on it.
    loadPaperSync(supabase, paperId).catch(() => null),
  ]);

  failIfError(paper);
  failIfError(job);
  failIfError(ideas);

  const row = paper.data;

  if (!row) {
    return null;
  }

  const relevance = toRelevanceView(row.relevance);
  const relatedIds = (relevance?.related ?? []).map((entry) => entry.arxivId);
  const titles = new Map<string, string | null>();

  if (relatedIds.length > 0) {
    const related = await supabase
      .from("papers")
      .select("arxiv_id, title")
      .in("arxiv_id", relatedIds);

    failIfError(related);

    for (const entry of related.data ?? []) {
      titles.set(entry.arxiv_id, entry.title);
    }
  }

  return {
    status: describeOwnerStatus(row, now),
    snoozedUntil: row.snoozed_until,
    readAt: row.read_at,
    label:
      RELEVANCE_LABELS.find((label) => label === row.relevance_label) ??
      null,
    score: row.relevance_score,
    reason: relevance?.reason ?? null,
    reasonPlain: relevance?.reasonPlain ?? null,
    // A related paper that has left the library since is not named.
    related: (relevance?.related ?? [])
      .filter((entry) => titles.has(entry.arxivId))
      .map((entry) => ({
        ...entry,
        title: titles.get(entry.arxivId)?.trim() || null,
      })),
    source: row.source === "scholar_inbox" ? "scholar_inbox" : "manual",
    sync,
    savedIdeas: (ideas.data ?? []).map((idea) => ({
      id: idea.id,
      text: idea.idea_text,
    })),
    models: listAnalysisModels().map((model) => ({
      ...model,
      replaces: analyses.some((choice) => choice.key === model.id),
    })),
    processingError: row.processing_error,
    job: job.data
      ? {
          kind: job.data.kind,
          model: job.data.model,
          status: job.data.status,
          attempts: job.data.attempts,
          lastError: job.data.last_error,
        }
      : null,
  };
}

// Null when the library has no such paper.
export async function loadPaperPage(
  supabase: SupabaseServerClient,
  arxivId: string,
  { owner, now = new Date() }: { owner: boolean; now?: Date },
): Promise<PaperPage | null> {
  if (!isArxivId(arxivId)) {
    return null;
  }

  const paper = await supabase
    .from("papers_public")
    .select(PUBLIC_COLUMNS)
    .eq("arxiv_id", arxivId)
    .maybeSingle<PublicRow>();

  failIfError(paper);

  const row = paper.data;

  if (!row?.id || !row.arxiv_id) {
    return null;
  }

  // Like every brief, the ones other models wrote know nothing about the
  // owner, so visitors may read them.
  const others = await supabase
    .from("paper_analyses")
    .select("model, brief")
    .eq("paper_id", row.id)
    .order("model");

  failIfError(others);

  const analyses = listAnalysisViews({
    brief: row.brief as Brief | null,
    processing_model: row.processing_model,
    other_analyses: (others.data ?? [])
      .filter((analysis) => analysis.model !== row.processing_model)
      .map((analysis) => ({
        model: analysis.model,
        brief: analysis.brief as unknown as Brief,
      })),
    summary_overview: row.summary_overview,
  }).map(
    (view): AnalysisChoice =>
      view.kind === "brief"
        ? {
            kind: "brief",
            key: view.key,
            label: view.label,
            brief: toBriefView(view.brief),
          }
        : {
            kind: "summary",
            key: view.key,
            label: view.label,
            summary: toEarlierSummary(row),
          },
  );

  return {
    id: row.id,
    arxivId: row.arxiv_id,
    title: row.title?.trim() || `arXiv ${row.arxiv_id}`,
    authors: cleanList(row.authors),
    tags: cleanList(row.tags),
    abstract: row.abstract?.trim() || null,
    addedAt: row.created_at,
    state:
      row.processing_status === "completed"
        ? "ready"
        : row.processing_status === "failed" ||
            row.processing_status === "refused"
          ? "failed"
          : "in_progress",
    pdfUrl: `https://arxiv.org/pdf/${row.arxiv_id}`,
    abstractUrl: `https://arxiv.org/abs/${row.arxiv_id}`,
    analyses,
    owner: owner ? await loadOwnerView(supabase, row.id, analyses, now) : null,
  };
}
