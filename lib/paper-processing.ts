import { GoogleGenAI } from "@google/genai";

import { logSystemAuditEvent } from "./auth/audit";
import { sendPaperReportEmail } from "./email/paper-report";
import { getErrorMessage } from "./errors";
import {
  ExternalRequestError,
  fetchExternalResource,
  invalidExternalResponseError,
} from "./external-request";
import { formatModelName } from "./model-names";
import {
  PermanentPaperProcessingError,
  RetryablePaperProcessingError,
} from "./paper-processing-errors";
import type { SupabaseServerClient } from "./supabase/server";

type PaperSummary = {
  title: string | null;
  authors: string[];
  abstract: string | null;
  overview: string;
  overview_easy: string;
  overview_caveman: string;
  main_contributions: string;
  main_contributions_easy: string;
  main_contributions_caveman: string;
  prior_work_delta: string;
  prior_work_delta_easy: string;
  prior_work_delta_caveman: string;
  project_ideas: string[];
};

const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
const ARXIV_PDF_TIMEOUT_MS = 30_000;
const ARXIV_PDF_MAX_BYTES = 40 * 1024 * 1024;
const GEMINI_TIMEOUT_MS = 180_000;

export function getGeminiApiKey() {
  return (
    process.env.GEMINI_API_KEY ??
    process.env.GOOGLE_API_KEY ??
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ??
    null
  );
}

export function getGeminiModel() {
  return process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL;
}

function parseJsonResponse(text?: string) {
  if (!text) {
    throw invalidExternalResponseError(
      "gemini",
      "Gemini returned an empty response.",
    );
  }

  const cleanedText = text
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();

  try {
    return JSON.parse(cleanedText) as PaperSummary;
  } catch {
    throw invalidExternalResponseError(
      "gemini",
      "Gemini returned malformed summary data.",
    );
  }
}

// The SDK reports a dropped connection as a bare "fetch failed" and a missed
// deadline as an abort. Errors that carry an HTTP status already explain
// themselves and are passed through.
function describeGeminiFailure(error: unknown) {
  if (typeof (error as { status?: unknown } | null)?.status === "number") {
    return error;
  }

  const timedOut =
    error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError");

  return new ExternalRequestError({
    service: "gemini",
    code: timedOut ? "UPSTREAM_TIMEOUT" : "UPSTREAM_NETWORK_ERROR",
    message: timedOut
      ? "Gemini request timed out."
      : "Gemini could not be reached.",
    retryable: true,
  });
}

async function summarizePaper(arxivId: string) {
  const apiKey = getGeminiApiKey();

  if (!apiKey) {
    // Retrying cannot supply a missing key.
    throw new PermanentPaperProcessingError(
      "Gemini is not configured. Add GEMINI_API_KEY to .env.local.",
    );
  }

  const { response: pdfResponse, body: pdfBytes } = await fetchExternalResource(
    `https://arxiv.org/pdf/${arxivId}`,
    { headers: { Accept: "application/pdf" } },
    {
      service: "arxiv",
      timeoutMs: ARXIV_PDF_TIMEOUT_MS,
      maxBytes: ARXIV_PDF_MAX_BYTES,
    },
  );
  const pdfContentType = pdfResponse.headers.get("content-type") ?? "";

  if (!pdfContentType.toLowerCase().startsWith("application/pdf")) {
    // arXiv answers 200 with an HTML notice while a new paper's PDF is still
    // being generated, so this is worth another attempt.
    throw new RetryablePaperProcessingError(
      "arXiv did not return a PDF for this paper yet.",
    );
  }

  const pdfBuffer = Buffer.from(pdfBytes);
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
        text:
          "Read this research paper and return only JSON with these fields: " +
          "title, authors, abstract, overview, overview_easy, overview_caveman, " +
          "main_contributions, main_contributions_easy, main_contributions_caveman, " +
          "prior_work_delta, prior_work_delta_easy, prior_work_delta_caveman, project_ideas. " +
          "Keep normal fields concise but specific. Easy fields should use simpler language for a smart non-specialist. " +
          "Caveman fields should be extremely plain and blunt, using short sentences and no jargon. " +
          "Return 1-2 project ideas as an array. If a string field is unavailable, use an empty string.",
      },
    ],
    config: {
      // Without a deadline a stalled request would hold the job until the
      // whole function is killed.
      abortSignal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
      httpOptions: { timeout: GEMINI_TIMEOUT_MS },
      responseMimeType: "application/json",
      responseJsonSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          title: { type: "string" },
          authors: {
            type: "array",
            items: { type: "string" },
          },
          abstract: { type: "string" },
          overview: { type: "string" },
          overview_easy: { type: "string" },
          overview_caveman: { type: "string" },
          main_contributions: { type: "string" },
          main_contributions_easy: { type: "string" },
          main_contributions_caveman: { type: "string" },
          prior_work_delta: { type: "string" },
          prior_work_delta_easy: { type: "string" },
          prior_work_delta_caveman: { type: "string" },
          project_ideas: {
            type: "array",
            items: { type: "string" },
            maxItems: 2,
          },
        },
        required: [
          "title",
          "authors",
          "abstract",
          "overview",
          "overview_easy",
          "overview_caveman",
          "main_contributions",
          "main_contributions_easy",
          "main_contributions_caveman",
          "prior_work_delta",
          "prior_work_delta_easy",
          "prior_work_delta_caveman",
          "project_ideas",
        ],
      },
    },
  }).catch((error: unknown) => {
    throw describeGeminiFailure(error);
  });

  return {
    model,
    summary: parseJsonResponse(response.text),
  };
}

// Step "read": downloads the PDF, has the model summarize it and stores the
// summary. Throws when it fails; the queue decides between another attempt and
// giving up.
export async function readPaper(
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

  const { model, summary } = await summarizePaper(arxivId);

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
}

type ReportPaperRow = {
  id: string;
  arxiv_id: string;
  title: string | null;
  authors: string[] | null;
  abstract: string | null;
  summary_overview: string | null;
  summary_contributions: string | null;
  summary_prior_work_delta: string | null;
  summary_project_ideas: string[] | null;
  processing_model: string | null;
  report_email_sent_at: string | null;
};

const REPORT_PAPER_COLUMNS =
  "id, arxiv_id, title, authors, abstract, summary_overview, summary_contributions, summary_prior_work_delta, summary_project_ideas, processing_model, report_email_sent_at";

// Step "notify": emails the report for a paper that has been read. It works
// from the stored summary, so it can run in a later attempt than the read.
// Throws when the email could not be sent.
export async function sendPaperReport(
  supabase: SupabaseServerClient,
  paperId: string,
) {
  const { data: paper, error: loadError } = await supabase
    .from("papers")
    .select(REPORT_PAPER_COLUMNS)
    .eq("id", paperId)
    .maybeSingle<ReportPaperRow>();

  if (loadError) {
    throw new Error(loadError.message);
  }

  if (!paper) {
    throw new PermanentPaperProcessingError(
      "The report cannot be sent: the paper no longer exists.",
    );
  }

  if (paper.report_email_sent_at) {
    // An earlier attempt sent it and stopped before the step was recorded.
    return;
  }

  if (
    !paper.summary_overview ||
    !paper.summary_contributions ||
    !paper.summary_prior_work_delta ||
    !paper.processing_model
  ) {
    throw new PermanentPaperProcessingError(
      "The report cannot be sent: the paper has no stored summary.",
    );
  }

  const auditMetadata = {
    source: "queue_runner",
    arxivId: paper.arxiv_id,
    model: paper.processing_model,
  };
  let emailResult: Awaited<ReturnType<typeof sendPaperReportEmail>>;

  try {
    emailResult = await sendPaperReportEmail({
      paperId: paper.id,
      arxivId: paper.arxiv_id,
      pdfUrl: `https://arxiv.org/pdf/${paper.arxiv_id}`,
      title: paper.title,
      authors: paper.authors ?? [],
      abstract: paper.abstract,
      overview: paper.summary_overview,
      contributions: paper.summary_contributions,
      priorWorkDelta: paper.summary_prior_work_delta,
      projectIdeas: paper.summary_project_ideas ?? [],
      model: formatModelName(paper.processing_model),
    });
  } catch (emailError) {
    const emailErrorMessage = getErrorMessage(
      emailError,
      "Unknown email error.",
    );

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
      metadata: { ...auditMetadata, error: emailErrorMessage },
    });

    throw emailError;
  }

  if (emailResult.status !== "sent") {
    await logSystemAuditEvent(supabase, {
      action: "paper_report_email_skipped",
      resourceType: "paper",
      resourceId: paperId,
      metadata: { ...auditMetadata, reason: "email_not_configured" },
    });
    return;
  }

  const sentAt = new Date().toISOString();

  await supabase
    .from("papers")
    .update({
      report_email_sent_at: sentAt,
      report_email_error: null,
      updated_at: sentAt,
    })
    .eq("id", paperId);

  await logSystemAuditEvent(supabase, {
    action: "paper_report_email_sent",
    resourceType: "paper",
    resourceId: paperId,
    metadata: { ...auditMetadata, emailId: emailResult.id ?? null },
  });
}
