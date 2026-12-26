import { after } from "next/server";

import { runPaperWorker } from "@/lib/jobs/paper-processing-jobs";
import { submitPaperUrl } from "@/lib/papers/submit-paper";
import { listAnalysisModels } from "@/lib/analysis/models";
import { invalidJsonResponse, missingSupabaseResponse } from "@/lib/api/responses";
import { logAdminAuditEvent } from "@/lib/auth/audit";
import { isAdminRequest, requireAdminRequest } from "@/lib/auth/admin";
import { getErrorMessage } from "@/lib/errors";
import { loadSyncByPaper } from "@/lib/scholar-inbox/store";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
// Adding a paper answers at once; the time is for reading it afterwards.
export const maxDuration = 300;

type PaperRequestBody = {
  url?: unknown;
};

type PaperRow = {
  id: string;
  [key: string]: unknown;
};

type PaperProcessingJobRow = {
  id: string;
  paper_id: string;
  status: string;
  attempts: number;
  run_after: string | null;
  locked_at: string | null;
  completed_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

type PaperAnalysisRow = {
  paper_id: string;
  model: string;
  brief: unknown;
  updated_at: string;
};

// What a signed-in owner sees in addition to the public columns, which the
// papers_public view defines.
const ADMIN_PAPER_COLUMNS = [
  "id",
  "arxiv_id",
  "url",
  "title",
  "authors",
  "abstract",
  "brief",
  "tags",
  "relevance",
  "relevance_label",
  "relevance_score",
  "relevance_profile_version",
  "summary_overview",
  "summary_overview_easy",
  "summary_overview_caveman",
  "summary_contributions",
  "summary_contributions_easy",
  "summary_contributions_caveman",
  "summary_prior_work_delta",
  "summary_prior_work_delta_easy",
  "summary_prior_work_delta_caveman",
  "summary_project_ideas",
  "rating",
  "verdict",
  "verdict_at",
  "verdict_source",
  "snoozed_until",
  "telegram_sent_at",
  "processing_status",
  "processing_model",
  "processing_error",
  "source",
  "source_paper_id",
  "source_message_id",
  "created_at",
].join(", ");

// How a paper's processing is going is for the owner only.
const JOB_COLUMNS =
  "id, paper_id, kind, model, status, attempts, run_after, locked_at, completed_at, created_at, updated_at, last_error";

export async function GET(request: Request) {
  const isAdmin = isAdminRequest(request);
  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  // Visitors read through the view, so nothing private can reach them.
  const { data, error } = isAdmin
    ? await supabase
        .from("papers")
        .select(ADMIN_PAPER_COLUMNS)
        .order("created_at", { ascending: false })
        .returns<PaperRow[]>()
    : await supabase
        .from("papers_public")
        .select("*")
        .order("created_at", { ascending: false })
        .returns<PaperRow[]>();

  if (error) {
    return Response.json(
      {
        error: "The papers could not be loaded.",
        details: error.message,
      },
      { status: 500 },
    );
  }

  const papers = data ?? [];
  const paperIds = papers.map((paper) => paper.id);
  const latestJobByPaperId = new Map<string, PaperProcessingJobRow>();

  if (isAdmin && paperIds.length > 0) {
    const { data: jobs, error: jobsError } = await supabase
      .from("paper_processing_jobs")
      .select(JOB_COLUMNS)
      .in("paper_id", paperIds)
      .order("created_at", { ascending: false })
      .returns<PaperProcessingJobRow[]>();

    if (jobsError) {
      return Response.json(
        {
          error: "The papers could not be loaded.",
          details: jobsError.message,
        },
        { status: 500 },
      );
    }

    for (const job of jobs ?? []) {
      if (!latestJobByPaperId.has(job.paper_id)) {
        latestJobByPaperId.set(job.paper_id, job);
      }
    }
  }

  // What Scholar Inbox was told about each paper, for the owner only. It is
  // shown next to the papers; the list does not depend on it.
  let syncByPaperId: Awaited<ReturnType<typeof loadSyncByPaper>> = new Map();

  if (isAdmin) {
    try {
      syncByPaperId = await loadSyncByPaper(supabase);
    } catch (syncError) {
      console.error("The Scholar Inbox state of the papers could not be loaded", {
        error: getErrorMessage(syncError, "Unknown error."),
      });
    }
  }

  // A paper carries its primary analysis itself. The ones other models wrote
  // come along so the reader can switch between them. Like every brief they
  // are written without knowledge of the owner, so visitors may see them.
  const { data: analyses, error: analysesError } = await supabase
    .from("paper_analyses")
    .select("paper_id, model, brief, updated_at")
    .order("model")
    .returns<PaperAnalysisRow[]>();

  if (analysesError) {
    return Response.json(
      {
        error: "The papers could not be loaded.",
        details: analysesError.message,
      },
      { status: 500 },
    );
  }

  const analysesByPaperId = new Map<string, PaperAnalysisRow[]>();

  for (const analysis of analyses ?? []) {
    const ofPaper = analysesByPaperId.get(analysis.paper_id) ?? [];

    ofPaper.push(analysis);
    analysesByPaperId.set(analysis.paper_id, ofPaper);
  }

  return Response.json({
    papers: papers.map((paper) => ({
      ...paper,
      other_analyses: (analysesByPaperId.get(paper.id) ?? [])
        .filter((analysis) => analysis.model !== paper.processing_model)
        .map(({ model, brief, updated_at }) => ({ model, brief, updated_at })),
      ...(isAdmin
        ? {
            latest_job: latestJobByPaperId.get(paper.id) ?? null,
            scholar_inbox: syncByPaperId.get(paper.id) ?? null,
          }
        : {}),
    })),
    // The models the owner can have a paper analysed with.
    ...(isAdmin ? { models: listAnalysisModels() } : {}),
  });
}

export async function POST(request: Request) {
  const startedAtMs = Date.now();
  const unauthorized = requireAdminRequest(request);

  if (unauthorized) {
    return unauthorized;
  }

  let body: PaperRequestBody;

  try {
    body = (await request.json()) as PaperRequestBody;
  } catch {
    return invalidJsonResponse();
  }

  if (typeof body.url !== "string" || body.url.trim().length === 0) {
    return Response.json(
      { error: "Please provide an arXiv or Scholar Inbox URL." },
      { status: 400 },
    );
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  try {
    const result = await submitPaperUrl(supabase, body.url.trim(), {
      auditSource: "app",
    });

    if (result.status === "invalid_url") {
      return Response.json({ error: result.error }, { status: 400 });
    }

    await logAdminAuditEvent(supabase, request, {
      action: "paper_submitted",
      resourceType: "paper",
      resourceId: result.paperId,
      metadata: {
        source: "app",
        arxivId: result.arxivId,
        status: result.status,
      },
    });

    after(() =>
      runPaperWorker(supabase, {
        source: "app",
        startedAtMs,
        maxDurationSeconds: maxDuration,
      }),
    );

    return Response.json(
      {
        status: result.status,
        paperId: result.paperId,
        arxivId: result.arxivId,
        processingStatus: result.processingStatus,
        jobId: result.jobId,
        url: result.url,
      },
      { status: result.status === "accepted" ? 202 : 200 },
    );
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "The paper could not be saved.",
      },
      { status: 500 },
    );
  }
}
