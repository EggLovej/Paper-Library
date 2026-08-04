import {
  missingSupabaseResponse,
  safeApiErrorResponse,
} from "@/lib/api/responses";
import { logAdminAuditEvent } from "@/lib/auth/audit";
import { requireAdminRequest } from "@/lib/auth/admin";
import {
  createSupabaseServerClient,
  getSingleRelation,
} from "@/lib/supabase/server";

export const runtime = "nodejs";

export async function DELETE(
  request: Request,
  context: RouteContext<"/api/projects/[id]">,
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
    .from("saved_project_ideas")
    .delete()
    .eq("id", id)
    .select(
      `
        id,
        paper_id,
        idea_text,
        paper:papers (
          id,
          arxiv_id,
          title
        )
      `,
    )
    .maybeSingle();

  if (error) {
    return safeApiErrorResponse(error, {
      context: "delete saved project",
      fallbackCode: "PROJECT_DELETE_FAILED",
      fallbackMessage: "The saved project could not be deleted.",
    });
  }

  if (!data) {
    return Response.json({ error: "Saved project not found." }, { status: 404 });
  }

  const paper = getSingleRelation(data.paper);

  await logAdminAuditEvent(supabase, request, {
    action: "project_idea_deleted",
    resourceType: "saved_project_idea",
    resourceId: id,
    metadata: {
      paperId: data.paper_id,
      ideaText: data.idea_text,
      paperTitle: paper?.title ?? null,
      arxivId: paper?.arxiv_id ?? null,
    },
  });

  return Response.json({ status: "deleted", projectId: id });
}
