import {
  getNonEmptyString,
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
import { requireAdminRequest } from "@/lib/auth/admin";
import type { Tables } from "@/lib/supabase/database.types";
import {
  createSupabaseServerClient,
  getSingleRelation,
} from "@/lib/supabase/server";

export const runtime = "nodejs";

type ProjectRequestBody = {
  paperId?: unknown;
  ideaText?: unknown;
};

type SavedProjectLibraryEntry = Tables<"saved_project_library_entries">;

const PROJECT_COLUMNS = `
  id,
  paper_id,
  idea_text,
  status,
  notes,
  created_at,
  updated_at,
  paper:papers (
    id,
    arxiv_id,
    url,
    title,
    authors,
    rating,
    processing_status,
    created_at
  )
`;

function serializeSavedProject(entry: SavedProjectLibraryEntry) {
  if (
    !entry.id ||
    !entry.paper_id ||
    !entry.idea_text ||
    !entry.status ||
    !entry.created_at ||
    !entry.paper_record_id ||
    !entry.paper_arxiv_id ||
    !entry.paper_url ||
    !entry.paper_processing_status ||
    !entry.paper_created_at
  ) {
    throw new Error("The project page returned an incomplete database row.");
  }

  return {
    id: entry.id,
    paper_id: entry.paper_id,
    idea_text: entry.idea_text,
    status: entry.status,
    notes: entry.notes,
    created_at: entry.created_at,
    updated_at: entry.updated_at,
    paper: {
      id: entry.paper_record_id,
      arxiv_id: entry.paper_arxiv_id,
      url: entry.paper_url,
      title: entry.paper_title,
      authors: entry.paper_authors,
      rating: entry.paper_rating,
      processing_status: entry.paper_processing_status,
      created_at: entry.paper_created_at,
    },
  };
}

export async function GET(request: Request) {
  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  let pageSize: number;
  let cursor: ReturnType<typeof decodePageCursor>;
  let search: string | null;

  try {
    const { searchParams } = new URL(request.url);
    pageSize = parsePageSize(searchParams.get("limit"));
    cursor = decodePageCursor(searchParams.get("cursor"));
    search = getBoundedSearchParameter(searchParams, "q");
  } catch (error) {
    if (error instanceof PaginationInputError) {
      return paginationErrorResponse(error);
    }

    throw error;
  }

  const { data, error } = await supabase.rpc("list_saved_projects_page", {
    p_page_size: pageSize + 1,
    ...(cursor
      ? {
          p_before_created_at: cursor.createdAt,
          p_before_id: cursor.id,
        }
      : {}),
    ...(search ? { p_search: search } : {}),
  });

  if (error) {
    return safeApiErrorResponse(error, {
      context: "list saved projects",
      fallbackCode: "PROJECTS_LOAD_FAILED",
      fallbackMessage: "The saved projects could not be loaded.",
    });
  }

  const rows = data ?? [];
  const hasMore = rows.length > pageSize;
  const pageRows = hasMore ? rows.slice(0, pageSize) : rows;
  const lastRow = pageRows.at(-1);

  return Response.json({
    projects: pageRows.map(serializeSavedProject),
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

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  let body: ProjectRequestBody;

  try {
    body = (await request.json()) as ProjectRequestBody;
  } catch {
    return invalidJsonResponse();
  }

  const paperId = getNonEmptyString(body.paperId);
  const ideaText = getNonEmptyString(body.ideaText);

  if (!paperId || !ideaText) {
    return Response.json(
      { error: "Please provide paperId and ideaText." },
      { status: 400 },
    );
  }

  const { data, error } = await supabase
    .from("saved_project_ideas")
    .insert({
      paper_id: paperId,
      idea_text: ideaText,
      status: "saved",
    })
    .select(PROJECT_COLUMNS)
    .single();

  if (error) {
    if (error.code === "23505") {
      const { data: existingProject, error: existingError } = await supabase
        .from("saved_project_ideas")
        .select(PROJECT_COLUMNS)
        .eq("paper_id", paperId)
        .eq("idea_text", ideaText)
        .maybeSingle();

      if (existingError) {
        return safeApiErrorResponse(existingError, {
          context: "load existing saved project",
          fallbackCode: "PROJECT_LOAD_FAILED",
          fallbackMessage: "The saved project could not be loaded.",
        });
      }

      return Response.json({
        status: "already_saved",
        project: existingProject,
      });
    }

    return safeApiErrorResponse(error, {
      context: "save project idea",
      fallbackCode: "PROJECT_SAVE_FAILED",
      fallbackMessage: "The project idea could not be saved.",
    });
  }

  const paper = getSingleRelation(data.paper);

  await logAdminAuditEvent(supabase, request, {
    action: "project_idea_saved",
    resourceType: "saved_project_idea",
    resourceId: data.id,
    metadata: {
      paperId,
      ideaText,
      paperTitle: paper?.title ?? null,
      arxivId: paper?.arxiv_id ?? null,
    },
  });

  return Response.json(
    {
      status: "saved",
      project: data,
    },
    { status: 201 },
  );
}
