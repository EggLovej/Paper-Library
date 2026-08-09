import { submitPaperUrl } from "@/lib/papers/submit-paper";
import {
  invalidJsonResponse,
  missingSupabaseResponse,
  safeApiErrorResponse,
} from "@/lib/api/responses";
import {
  PaginationInputError,
  decodePageCursor,
  encodePageCursor,
  getBoundedSearchParameter,
  paginationErrorResponse,
  parsePageSize,
} from "@/lib/api/pagination";
import { logAdminAuditEvent } from "@/lib/auth/audit";
import { isAdminRequest, requireAdminRequest } from "@/lib/auth/admin";
import { isPaperRating } from "@/lib/paper-ratings";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { Tables } from "@/lib/supabase/database.types";

export const runtime = "nodejs";
export const maxDuration = 60;

type PaperRequestBody = {
  url?: unknown;
};

type PaperLibraryEntry = Tables<"paper_library_entries">;

const PAPER_VIEWS = new Set([
  "all",
  "inbox",
  "active",
  "failed",
  "reading_stack",
  "toss_pile",
]);

function getPaperView(value: string | null) {
  const view = value ?? "all";

  if (!PAPER_VIEWS.has(view)) {
    throw new PaginationInputError("The paper view is invalid.");
  }

  return view;
}

function getRatingFilter(value: string | null) {
  const rating = value ?? "any";

  if (rating !== "any" && rating !== "unrated" && !isPaperRating(rating)) {
    throw new PaginationInputError("The verdict filter is invalid.");
  }

  return rating;
}

function requirePaperEntry(entry: PaperLibraryEntry) {
  if (
    !entry.id ||
    !entry.arxiv_id ||
    !entry.url ||
    !entry.processing_status ||
    !entry.created_at
  ) {
    throw new Error("The paper page returned an incomplete database row.");
  }

  return {
    id: entry.id,
    arxiv_id: entry.arxiv_id,
    url: entry.url,
    processing_status: entry.processing_status,
    created_at: entry.created_at,
  };
}

function serializePaper(entry: PaperLibraryEntry, isAdmin: boolean) {
  const required = requirePaperEntry(entry);

  if (
    entry.latest_job_id &&
    (!entry.latest_job_status ||
      entry.latest_job_attempts === null ||
      entry.latest_job_max_attempts === null ||
      !entry.latest_job_run_after ||
      !entry.latest_job_created_at ||
      !entry.latest_job_updated_at)
  ) {
    throw new Error("The paper page returned an incomplete latest job.");
  }

  const latestJob = entry.latest_job_id
    ? {
        id: entry.latest_job_id,
        paper_id: required.id,
        status: entry.latest_job_status,
        attempts: entry.latest_job_attempts,
        max_attempts: entry.latest_job_max_attempts,
        run_after: entry.latest_job_run_after,
        locked_at: entry.latest_job_locked_at,
        completed_at: entry.latest_job_completed_at,
        created_at: entry.latest_job_created_at,
        updated_at: entry.latest_job_updated_at,
        ...(isAdmin ? { last_error: entry.latest_job_last_error } : {}),
      }
    : null;
  const publicPaper = {
    ...required,
    title: entry.title,
    authors: entry.authors,
    abstract: entry.abstract,
    summary_overview: entry.summary_overview,
    summary_overview_easy: entry.summary_overview_easy,
    summary_overview_caveman: entry.summary_overview_caveman,
    summary_contributions: entry.summary_contributions,
    summary_contributions_easy: entry.summary_contributions_easy,
    summary_contributions_caveman: entry.summary_contributions_caveman,
    summary_prior_work_delta: entry.summary_prior_work_delta,
    summary_prior_work_delta_easy: entry.summary_prior_work_delta_easy,
    summary_prior_work_delta_caveman: entry.summary_prior_work_delta_caveman,
    summary_project_ideas: entry.summary_project_ideas,
    rating: entry.rating,
    processing_model: entry.processing_model,
    latest_job: latestJob,
  };

  if (!isAdmin) {
    return publicPaper;
  }

  return {
    ...publicPaper,
    processing_error: entry.processing_error,
    source: entry.source,
    source_paper_id: entry.source_paper_id,
    source_message_id: entry.source_message_id,
    report_email_sent_at: entry.report_email_sent_at,
    report_email_error: entry.report_email_error,
  };
}

export async function GET(request: Request) {
  const isAdmin = isAdminRequest(request);
  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  let pageSize: number;
  let cursor: ReturnType<typeof decodePageCursor>;
  let view: string;
  let rating: string;
  let search: string | null;
  let author: string | null;
  let model: string | null;

  try {
    const { searchParams } = new URL(request.url);
    pageSize = parsePageSize(searchParams.get("limit"));
    cursor = decodePageCursor(searchParams.get("cursor"));
    view = getPaperView(searchParams.get("view"));
    rating = getRatingFilter(searchParams.get("rating"));
    search = getBoundedSearchParameter(searchParams, "q");
    author = getBoundedSearchParameter(searchParams, "author", 200);
    model = getBoundedSearchParameter(searchParams, "model", 200);
  } catch (error) {
    if (error instanceof PaginationInputError) {
      return paginationErrorResponse(error);
    }

    throw error;
  }

  const { data, error } = await supabase.rpc("list_papers_page", {
    p_page_size: pageSize + 1,
    p_view: view,
    p_rating: rating,
    ...(cursor
      ? {
          p_before_created_at: cursor.createdAt,
          p_before_id: cursor.id,
        }
      : {}),
    ...(search ? { p_search: search } : {}),
    ...(author ? { p_author: author } : {}),
    ...(model ? { p_model: model } : {}),
  });

  if (error) {
    return safeApiErrorResponse(error, {
      context: "list papers",
      fallbackCode: "PAPERS_LOAD_FAILED",
      fallbackMessage: "The papers could not be loaded.",
    });
  }

  const rows = data ?? [];
  const hasMore = rows.length > pageSize;
  const pageRows = hasMore ? rows.slice(0, pageSize) : rows;
  const lastRow = pageRows.at(-1);

  return Response.json({
    papers: pageRows.map((paper) => serializePaper(paper, isAdmin)),
    pagination: {
      hasMore,
      nextCursor:
        hasMore && lastRow?.created_at && lastRow.id
          ? encodePageCursor({
              createdAt: lastRow.created_at,
              id: lastRow.id,
            })
          : null,
    },
  });
}

export async function POST(request: Request) {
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
      signal: request.signal,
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
    return safeApiErrorResponse(error, {
      context: "submit paper",
      fallbackCode: "PAPER_SUBMISSION_FAILED",
      fallbackMessage: "The paper could not be saved.",
      upstreamMessage: "The paper source could not be reached. Please try again.",
    });
  }
}
