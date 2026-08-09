import { isPaperRating } from "@/lib/paper-ratings";
import {
  invalidJsonResponse,
  missingSupabaseResponse,
  safeApiErrorResponse,
} from "@/lib/api/responses";
import { logAdminAuditEvent } from "@/lib/auth/audit";
import { requireAdminRequest } from "@/lib/auth/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

type RatingRequestBody = {
  rating?: unknown;
};

const MUTATED_PAPER_COLUMNS =
  "id, arxiv_id, url, title, authors, abstract, summary_overview, summary_overview_easy, summary_overview_caveman, summary_contributions, summary_contributions_easy, summary_contributions_caveman, summary_prior_work_delta, summary_prior_work_delta_easy, summary_prior_work_delta_caveman, summary_project_ideas, rating, processing_status, processing_error, processing_model, source, source_paper_id, source_message_id, report_email_sent_at, report_email_error, created_at, updated_at";

export async function PATCH(
  request: Request,
  context: RouteContext<"/api/papers/[id]">,
) {
  const unauthorized = requireAdminRequest(request);

  if (unauthorized) {
    return unauthorized;
  }

  const { id } = await context.params;
  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  let body: RatingRequestBody;

  try {
    body = (await request.json()) as RatingRequestBody;
  } catch {
    return invalidJsonResponse();
  }

  if (
    body.rating !== null &&
    body.rating !== undefined &&
    !isPaperRating(body.rating)
  ) {
    return Response.json(
      { error: "Please provide a valid rating." },
      { status: 400 },
    );
  }

  const { data, error } = await supabase
    .from("papers")
    .update({
      rating: body.rating ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .select(MUTATED_PAPER_COLUMNS)
    .maybeSingle();

  if (error) {
    return safeApiErrorResponse(error, {
      context: "update paper rating",
      fallbackCode: "PAPER_UPDATE_FAILED",
      fallbackMessage: "The paper could not be updated.",
    });
  }

  if (!data) {
    return Response.json({ error: "Paper not found." }, { status: 404 });
  }

  await logAdminAuditEvent(supabase, request, {
    action: "paper_rating_updated",
    resourceType: "paper",
    resourceId: id,
    metadata: { rating: data.rating ?? null, source: "app" },
  });

  return Response.json({ paper: data });
}

export async function DELETE(
  request: Request,
  context: RouteContext<"/api/papers/[id]">,
) {
  const unauthorized = requireAdminRequest(request);

  if (unauthorized) {
    return unauthorized;
  }

  const { id } = await context.params;
  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  const { data, error } = await supabase
    .from("papers")
    .delete()
    .eq("id", id)
    .select("id")
    .maybeSingle();

  if (error) {
    return safeApiErrorResponse(error, {
      context: "delete paper",
      fallbackCode: "PAPER_DELETE_FAILED",
      fallbackMessage: "The paper could not be deleted.",
    });
  }

  if (!data) {
    return Response.json({ error: "Paper not found." }, { status: 404 });
  }

  await logAdminAuditEvent(supabase, request, {
    action: "paper_deleted",
    resourceType: "paper",
    resourceId: id,
  });

  return Response.json({ status: "deleted", paperId: id });
}
