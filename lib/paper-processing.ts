import { GoogleGenAI } from "@google/genai";

import generationConfig from "@/config/paper-generation.json";

import { logSystemAuditEvent } from "./auth/audit";
import { sendPaperReportEmail } from "./email/paper-report";
import { formatModelName } from "./model-names";
import { recordPaperGenerationRun } from "./paper-generation-runs";
import {
  classifyPaperProcessingError,
  PermanentPaperProcessingError,
  RetryablePaperProcessingError,
} from "./paper-processing-errors";
import {
  PAPER_SUMMARY_PROMPT_TEXT,
  PAPER_SUMMARY_PROMPT_VERSION,
  PAPER_SUMMARY_RESPONSE_SCHEMA,
  type PaperSummary,
} from "./paper-summary-prompt";
import type { SupabaseServerClient } from "./supabase/server";

export function getGeminiApiKey() {
  return (
    process.env.GEMINI_API_KEY ??
    process.env.GOOGLE_API_KEY ??
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ??
    null
  );
}

export function getGeminiModel() {
  return process.env.GEMINI_MODEL ?? generationConfig.defaultModel;
}

function parseJsonResponse(text?: string) {
  if (!text) {
    throw new Error("Gemini returned an empty response.");
  }

  const cleanedText = text
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();

  return JSON.parse(cleanedText) as PaperSummary;
}

async function summarizePaper(arxivId: string) {
  const apiKey = getGeminiApiKey();

  if (!apiKey) {
    throw new PermanentPaperProcessingError(
      "Gemini is not configured. Add GEMINI_API_KEY to .env.local.",
    );
  }

  const pdfResponse = await fetch(`https://arxiv.org/pdf/${arxivId}`);

  if (!pdfResponse.ok) {
    const message = `Could not fetch arXiv PDF (${pdfResponse.status}).`;

    if (
      pdfResponse.status === 408 ||
      pdfResponse.status === 425 ||
      pdfResponse.status === 429 ||
      pdfResponse.status >= 500
    ) {
      throw new RetryablePaperProcessingError(message);
    }

    throw new PermanentPaperProcessingError(message);
  }

  const pdfBuffer = Buffer.from(await pdfResponse.arrayBuffer());
  const ai = new GoogleGenAI({ apiKey });
  const model = getGeminiModel();

  const response = await ai.models.generateContent({
    model,
    contents: [
      {
        inlineData: {
          data: pdfBuffer.toString("base64"),
          mimeType: "application/pdf",
        },
      },
      {
        text: PAPER_SUMMARY_PROMPT_TEXT,
      },
    ],
    config: {
      responseMimeType: "application/json",
      responseJsonSchema: PAPER_SUMMARY_RESPONSE_SCHEMA,
    },
  });

  return {
    model,
    summary: parseJsonResponse(response.text),
  };
}

export async function processPaper(
  supabase: SupabaseServerClient,
  paperId: string,
  arxivId: string,
) {
  await supabase
    .from("papers")
    .update({
      processing_status: "processing",
      processing_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", paperId);

  const generationStartedAt = Date.now();
  let generationSucceeded = false;
  let generationRunId: string | null = null;
  let model = getGeminiModel();

  try {
    const generation = await summarizePaper(arxivId);
    const summary = generation.summary;
    model = generation.model;
    generationSucceeded = true;

    const generationRun = await recordPaperGenerationRun(supabase, {
      paperId,
      arxivId,
      model,
      promptVersion: PAPER_SUMMARY_PROMPT_VERSION,
      promptText: PAPER_SUMMARY_PROMPT_TEXT,
      status: "completed",
      output: summary,
      latencyMs: Date.now() - generationStartedAt,
    });
    generationRunId = generationRun.runId;

    const { error } = await supabase
      .from("papers")
      .update({
        title: summary.title,
        authors: summary.authors,
        abstract: summary.abstract || null,
        summary_overview: summary.overview,
        summary_overview_easy: summary.overview_easy,
        summary_overview_caveman: summary.overview_caveman,
        summary_contributions: summary.main_contributions,
        summary_contributions_easy: summary.main_contributions_easy,
        summary_contributions_caveman: summary.main_contributions_caveman,
        summary_prior_work_delta: summary.prior_work_delta,
        summary_prior_work_delta_easy: summary.prior_work_delta_easy,
        summary_prior_work_delta_caveman: summary.prior_work_delta_caveman,
        summary_project_ideas: summary.project_ideas,
        processing_status: "completed",
        processing_error: null,
        processing_model: model,
        updated_at: new Date().toISOString(),
      })
      .eq("id", paperId);

    if (error) {
      throw new Error(error.message);
    }

    let reportEmail:
      | { status: "sent"; id: string | null }
      | { status: "skipped" }
      | { status: "failed"; error: string } = { status: "skipped" };

    try {
      const emailResult = await sendPaperReportEmail({
        paperId,
        arxivId,
        pdfUrl: `https://arxiv.org/pdf/${arxivId}`,
        title: summary.title,
        authors: summary.authors,
        abstract: summary.abstract,
        overview: summary.overview,
        contributions: summary.main_contributions,
        priorWorkDelta: summary.prior_work_delta,
        projectIdeas: summary.project_ideas,
        model: formatModelName(model),
      });

      if (emailResult.status === "sent") {
        reportEmail = { status: "sent", id: emailResult.id ?? null };
        await supabase
          .from("papers")
          .update({
            report_email_sent_at: new Date().toISOString(),
            report_email_error: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", paperId);

        await logSystemAuditEvent(supabase, {
          action: "paper_report_email_sent",
          resourceType: "paper",
          resourceId: paperId,
          metadata: {
            source: "queue_runner",
            arxivId,
            model,
            emailId: emailResult.id ?? null,
          },
        });
      } else {
        reportEmail = { status: "skipped" };
        await logSystemAuditEvent(supabase, {
          action: "paper_report_email_skipped",
          resourceType: "paper",
          resourceId: paperId,
          metadata: {
            source: "queue_runner",
            arxivId,
            model,
            reason: "email_not_configured",
          },
        });
      }
    } catch (emailError) {
      const emailErrorMessage =
        emailError instanceof Error
          ? emailError.message
          : "Unknown email error.";
      reportEmail = { status: "failed", error: emailErrorMessage };

      await supabase
        .from("papers")
        .update({
          report_email_error: emailErrorMessage,
          updated_at: new Date().toISOString(),
        })
        .eq("id", paperId);

      await logSystemAuditEvent(supabase, {
        action: "paper_report_email_failed",
        resourceType: "paper",
        resourceId: paperId,
        metadata: {
          source: "queue_runner",
          arxivId,
          model,
          error: emailErrorMessage,
        },
      });
    }

    return {
      status: "completed" as const,
      summary,
      generationRunId,
      reportEmail,
    };
  } catch (error) {
    const failure = classifyPaperProcessingError(error);
    const message = failure.message;

    if (!generationSucceeded) {
      const generationRun = await recordPaperGenerationRun(supabase, {
        paperId,
        arxivId,
        model,
        promptVersion: PAPER_SUMMARY_PROMPT_VERSION,
        promptText: PAPER_SUMMARY_PROMPT_TEXT,
        status: "failed",
        latencyMs: Date.now() - generationStartedAt,
        error: message,
      });
      generationRunId = generationRun.runId;
    }

    await supabase
      .from("papers")
      .update({
        processing_error: message,
        updated_at: new Date().toISOString(),
      })
      .eq("id", paperId);

    return {
      status: "failed" as const,
      error: message,
      retryable: failure.retryable,
      generationRunId,
    };
  }
}
