import {
  invalidJsonResponse,
  missingSupabaseResponse,
  safeApiErrorResponse,
} from "@/lib/api/responses";
import { logAdminAuditEvent } from "@/lib/auth/audit";
import { requireAdminRequest } from "@/lib/auth/admin";
import { sendPaperReportEmail } from "@/lib/email/paper-report";
import { formatModelName } from "@/lib/model-names";
import { getSanitizedErrorDiagnostic } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { Tables } from "@/lib/supabase/database.types";

export const runtime = "nodejs";
export const maxDuration = 60;

type ReportPaper = Pick<
  Tables<"papers">,
  | "processing_status"
  | "summary_overview"
  | "summary_contributions"
  | "summary_prior_work_delta"
  | "processing_model"
>;

const REPORT_PAPER_COLUMNS =
  "id, arxiv_id, title, authors, abstract, summary_overview, summary_contributions, summary_prior_work_delta, summary_project_ideas, processing_status, processing_model";

function getMissingReportField(paper: ReportPaper) {
  if (paper.processing_status !== "completed") {
    return "paper is not completed";
  }

  if (!paper.summary_overview) {
    return "overview";
  }

  if (!paper.summary_contributions) {
    return "main contributions";
  }

  if (!paper.summary_prior_work_delta) {
    return "prior-work delta";
  }

  if (!paper.processing_model) {
    return "model";
  }

  return null;
}

export async function POST(
  request: Request,
  context: RouteContext<"/api/papers/[id]/report-email/resend">,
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

  try {
    await request.json();
  } catch {
    // Empty POST bodies are fine; reject only malformed non-empty JSON.
    const contentLength = request.headers.get("content-length");

    if (contentLength && contentLength !== "0") {
      return invalidJsonResponse();
    }
  }

  const { data: paper, error: loadError } = await supabase
    .from("papers")
    .select(REPORT_PAPER_COLUMNS)
    .eq("id", id)
    .maybeSingle();

  if (loadError) {
    return safeApiErrorResponse(loadError, {
      context: "load paper for report email",
      fallbackCode: "PAPER_LOAD_FAILED",
      fallbackMessage: "The paper could not be loaded.",
    });
  }

  if (!paper) {
    return Response.json({ error: "Paper not found." }, { status: 404 });
  }

  const missingField = getMissingReportField(paper);

  if (missingField) {
    return Response.json(
      { error: `The report email cannot be sent yet: missing ${missingField}.` },
      { status: 400 },
    );
  }

  try {
    const emailResult = await sendPaperReportEmail({
      paperId: paper.id,
      arxivId: paper.arxiv_id,
      pdfUrl: `https://arxiv.org/pdf/${paper.arxiv_id}`,
      title: paper.title,
      authors: paper.authors ?? [],
      abstract: paper.abstract,
      overview: paper.summary_overview!,
      contributions: paper.summary_contributions!,
      priorWorkDelta: paper.summary_prior_work_delta!,
      projectIdeas: paper.summary_project_ideas ?? [],
      model: formatModelName(paper.processing_model!),
    }, {
      signal: request.signal,
    });

    if (emailResult.status !== "sent") {
      await logAdminAuditEvent(supabase, request, {
        action: "paper_report_email_skipped",
        resourceType: "paper",
        resourceId: paper.id,
        metadata: {
          source: "app",
          arxivId: paper.arxiv_id,
          model: paper.processing_model,
          reason: "email_not_configured",
        },
      });

      return Response.json(
        { error: "Report email is not configured." },
        { status: 400 },
      );
    }

    const sentAt = new Date().toISOString();
    const { data: updatedPaper, error: updateError } = await supabase
      .from("papers")
      .update({
        report_email_sent_at: sentAt,
        report_email_error: null,
        updated_at: sentAt,
      })
      .eq("id", paper.id)
      .select("id, report_email_sent_at, report_email_error, updated_at")
      .single();

    if (updateError) {
      return safeApiErrorResponse(updateError, {
        context: "record report email delivery",
        fallbackCode: "REPORT_EMAIL_STATE_UPDATE_FAILED",
        fallbackMessage:
          "The report email was sent, but its delivery state could not be updated.",
      });
    }

    await logAdminAuditEvent(supabase, request, {
      action: "paper_report_email_resent",
      resourceType: "paper",
      resourceId: paper.id,
      metadata: {
        source: "app",
        arxivId: paper.arxiv_id,
        model: paper.processing_model,
        emailId: emailResult.id ?? null,
      },
    });

    return Response.json({ status: "sent", paper: updatedPaper });
  } catch (error) {
    const diagnostic = getSanitizedErrorDiagnostic(error);

    await supabase
      .from("papers")
      .update({
        report_email_error: diagnostic.message,
        updated_at: new Date().toISOString(),
      })
      .eq("id", paper.id);

    await logAdminAuditEvent(supabase, request, {
      action: "paper_report_email_failed",
      resourceType: "paper",
      resourceId: paper.id,
      metadata: {
        source: "app",
        arxivId: paper.arxiv_id,
        model: paper.processing_model,
        error: diagnostic.message,
        code: diagnostic.code ?? null,
        status: diagnostic.status ?? null,
        retryable: diagnostic.retryable ?? null,
      },
    });

    return safeApiErrorResponse(error, {
      context: "send report email",
      fallbackCode: "REPORT_EMAIL_SEND_FAILED",
      fallbackMessage: "The report email could not be sent.",
      fallbackStatus: 502,
      upstreamMessage:
        "The report email service is unavailable. Please try again.",
    });
  }
}
