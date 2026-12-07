import { invalidJsonResponse, missingSupabaseResponse } from "@/lib/api/responses";
import { logAdminAuditEvent } from "@/lib/auth/audit";
import { requireAdminRequest } from "@/lib/auth/admin";
import {
  REPORT_PAPER_COLUMNS,
  buildPaperReport,
  sendPaperReportEmail,
} from "@/lib/email/paper-report";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const maxDuration = 60;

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
    .select(`${REPORT_PAPER_COLUMNS}, processing_status`)
    .eq("id", id)
    .maybeSingle();

  if (loadError) {
    return Response.json(
      { error: "The paper could not be loaded.", details: loadError.message },
      { status: 500 },
    );
  }

  if (!paper) {
    return Response.json({ error: "Paper not found." }, { status: 404 });
  }

  const report =
    paper.processing_status === "completed" ? buildPaperReport(paper) : null;

  if (!report) {
    return Response.json(
      {
        error:
          "The report email cannot be sent yet: the paper has not been read.",
      },
      { status: 400 },
    );
  }

  try {
    const emailResult = await sendPaperReportEmail(report);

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
      return Response.json(
        {
          error: "The report email was sent, but the paper could not be updated.",
          details: updateError.message,
        },
        { status: 500 },
      );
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
    const message =
      error instanceof Error ? error.message : "Unknown report email error.";

    await supabase
      .from("papers")
      .update({
        report_email_error: message,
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
        error: message,
      },
    });

    return Response.json(
      { error: "The report email could not be sent.", details: message },
      { status: 502 },
    );
  }
}
