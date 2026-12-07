import { GoogleGenAI } from "@google/genai";

import {
  getClaudeModel,
  readPaperWithClaude,
  scorePaperWithClaude,
} from "./analysis/claude";
import { loadInterestProfile } from "./analysis/profile";
import {
  READ_PROMPT_VERSION,
  READ_SYSTEM_PROMPT,
  SCORE_PROMPT_VERSION,
  SCORE_SYSTEM_PROMPT,
} from "./analysis/prompts";
import {
  pickRelatedShortlist,
  rankKnownTags,
  type LibraryPaper,
} from "./analysis/related";
import { recordAnalysisRun } from "./analysis/runs";
import { BriefSchema, type Brief } from "./analysis/schema";
import { fetchArxivMetadata } from "./arxiv-metadata";
import { downloadArxivPdf } from "./arxiv-pdf";
import { logSystemAuditEvent } from "./auth/audit";
import {
  REPORT_PAPER_COLUMNS,
  buildPaperReport,
  sendPaperReportEmail,
} from "./email/paper-report";
import { getErrorMessage } from "./errors";
import {
  ExternalRequestError,
  invalidExternalResponseError,
} from "./external-request";
import {
  PaperRefusedError,
  PermanentPaperProcessingError,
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
const GEMINI_TIMEOUT_MS = 180_000;

// Which model reads new papers. Gemini writes the older three-paragraph
// summary; Claude writes a brief and judges it against the interest profile.
export function getAnalysisProvider() {
  return process.env.ANALYSIS_PROVIDER === "claude" ? "claude" : "gemini";
}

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

  const pdfBytes = await downloadArxivPdf(arxivId);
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

type PaperIdentity = {
  paperId: string;
  arxivId: string;
};

// Title, authors and abstract come from arXiv. This looks up every paper that
// has none yet in one request, so titles show up before the papers are read.
export async function fillMissingPaperMetadata(
  supabase: SupabaseServerClient,
) {
  const { data: papers, error } = await supabase
    .from("papers")
    .select("id, arxiv_id")
    .is("title", null)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    throw new Error(error.message);
  }

  if (!papers || papers.length === 0) {
    return 0;
  }

  const metadata = await fetchArxivMetadata(
    papers.map((paper) => paper.arxiv_id),
  );
  let filled = 0;

  for (const paper of papers) {
    const found = metadata.get(paper.arxiv_id);

    if (!found) {
      continue;
    }

    const { error: updateError } = await supabase
      .from("papers")
      .update({
        title: found.title,
        authors: found.authors,
        abstract: found.abstract || null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", paper.id)
      .is("title", null);

    if (!updateError) {
      filled += 1;
    }
  }

  return filled;
}

// The title and authors of one paper, asking arXiv when they are not stored
// yet. A paper can be read without them, so a failed lookup is not an error.
async function loadPaperMetadata(
  supabase: SupabaseServerClient,
  { paperId, arxivId }: PaperIdentity,
) {
  const { data: paper } = await supabase
    .from("papers")
    .select("title, authors")
    .eq("id", paperId)
    .maybeSingle();

  if (paper?.title) {
    return { title: paper.title, authors: paper.authors ?? [] };
  }

  try {
    const found = (await fetchArxivMetadata([arxivId])).get(arxivId);

    if (found) {
      await supabase
        .from("papers")
        .update({
          title: found.title,
          authors: found.authors,
          abstract: found.abstract || null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", paperId);

      return { title: found.title, authors: found.authors };
    }
  } catch (error) {
    console.warn("arXiv metadata could not be loaded", {
      arxivId,
      error: getErrorMessage(error, "Unknown error."),
    });
  }

  return { title: null, authors: [] as string[] };
}

// The tags already in use, most common first, so that a new paper can join an
// existing group instead of opening a near-duplicate one.
async function loadKnownTags(supabase: SupabaseServerClient) {
  const { data } = await supabase
    .from("papers")
    .select("tags")
    .not("tags", "eq", "{}");

  return rankKnownTags((data ?? []).map((row) => row.tags));
}

function parseBrief(value: unknown): Brief | null {
  const parsed = BriefSchema.safeParse(value);

  return parsed.success ? parsed.data : null;
}

async function readPaperIntoSummary(
  supabase: SupabaseServerClient,
  { paperId, arxivId }: PaperIdentity,
) {
  const { model, summary } = await summarizePaper(arxivId);
  const { data: known } = await supabase
    .from("papers")
    .select("title")
    .eq("id", paperId)
    .maybeSingle();

  const { error } = await supabase
    .from("papers")
    .update({
      // arXiv's own title and authors win over the model's transcription.
      ...(known?.title
        ? {}
        : {
            title: summary.title,
            authors: summary.authors,
            abstract: summary.abstract || null,
          }),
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

async function readPaperIntoBrief(
  supabase: SupabaseServerClient,
  identity: PaperIdentity,
) {
  const { paperId, arxivId } = identity;
  const metadata = await loadPaperMetadata(supabase, identity);
  const pdf = await downloadArxivPdf(arxivId);
  const knownTags = await loadKnownTags(supabase);
  const startedAt = Date.now();
  let result: Awaited<ReturnType<typeof readPaperWithClaude>>;

  try {
    result = await readPaperWithClaude({
      pdf,
      arxivId,
      title: metadata.title,
      authors: metadata.authors,
      knownTags,
    });
  } catch (error) {
    await recordAnalysisRun(supabase, identity, "read", {
      status: "failed",
      error: getErrorMessage(error, "Unknown error."),
      model: getClaudeModel(),
      promptVersion: READ_PROMPT_VERSION,
      promptText: READ_SYSTEM_PROMPT,
      latencyMs: Date.now() - startedAt,
    });

    throw error;
  }

  if (result.status === "refused") {
    const message = `Claude declined to read this paper${result.category ? ` (${result.category})` : ""}.`;

    await recordAnalysisRun(supabase, identity, "read", {
      status: "refused",
      run: result.run,
      error: result.explanation ?? message,
    });

    throw new PaperRefusedError(message);
  }

  await recordAnalysisRun(supabase, identity, "read", {
    status: "completed",
    run: result.run,
    output: result.output,
  });

  const { error } = await supabase
    .from("papers")
    .update({
      brief: result.output,
      brief_prompt_version: result.run.promptVersion,
      tags: result.output.tags,
      // The relevance was judged on an earlier brief, if at all.
      relevance: null,
      relevance_label: null,
      relevance_score: null,
      relevance_profile_version: null,
      processing_status: "completed",
      processing_error: null,
      processing_model: result.run.model,
      updated_at: new Date().toISOString(),
    })
    .eq("id", paperId);

  if (error) {
    throw new Error(error.message);
  }
}

// Step "read": downloads the PDF, has the model read it and stores the
// result. Throws when it fails; the queue decides between another attempt and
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

  if (getAnalysisProvider() === "claude") {
    await readPaperIntoBrief(supabase, { paperId, arxivId });
  } else {
    await readPaperIntoSummary(supabase, { paperId, arxivId });
  }
}

function getTldr(brief: unknown) {
  if (brief && typeof brief === "object" && "tldr" in brief) {
    return typeof brief.tldr === "string" ? brief.tldr : null;
  }

  return null;
}

async function loadLibrary(
  supabase: SupabaseServerClient,
): Promise<LibraryPaper[]> {
  const { data, error } = await supabase
    .from("papers")
    .select("arxiv_id, title, tags, brief, summary_overview, rating")
    .eq("processing_status", "completed");

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []).map((paper) => ({
    arxivId: paper.arxiv_id,
    title: paper.title,
    tags: paper.tags ?? [],
    summary:
      getTldr(paper.brief) ?? paper.summary_overview?.slice(0, 320) ?? null,
    verdict: paper.rating,
  }));
}

// Step "score": judges a paper that has a brief against the owner's interest
// profile and stores the result. It works from the stored brief, so it never
// reads a PDF and can run again whenever the profile changes. Papers without
// a brief, and a library without a profile, are left as they are.
export async function scorePaper(
  supabase: SupabaseServerClient,
  paperId: string,
) {
  if (getAnalysisProvider() !== "claude") {
    return;
  }

  const { data: paper, error: loadError } = await supabase
    .from("papers")
    .select("id, arxiv_id, title, authors, brief")
    .eq("id", paperId)
    .maybeSingle();

  if (loadError) {
    throw new Error(loadError.message);
  }

  const brief = parseBrief(paper?.brief);

  if (!paper || !brief) {
    return;
  }

  const profile = await loadInterestProfile(supabase);

  if (!profile) {
    return;
  }

  const identity = { paperId: paper.id, arxivId: paper.arxiv_id };
  const shortlist = pickRelatedShortlist(
    {
      arxivId: paper.arxiv_id,
      title: paper.title,
      tags: brief.tags,
      summary: brief.tldr,
    },
    await loadLibrary(supabase),
  );
  const startedAt = Date.now();
  let result: Awaited<ReturnType<typeof scorePaperWithClaude>>;

  try {
    result = await scorePaperWithClaude({
      profile: profile.statement,
      paper: {
        arxivId: paper.arxiv_id,
        title: paper.title,
        authors: paper.authors ?? [],
        brief,
      },
      shortlist,
    });
  } catch (error) {
    await recordAnalysisRun(supabase, identity, "score", {
      status: "failed",
      error: getErrorMessage(error, "Unknown error."),
      model: getClaudeModel(),
      promptVersion: SCORE_PROMPT_VERSION,
      promptText: SCORE_SYSTEM_PROMPT,
      latencyMs: Date.now() - startedAt,
    });

    throw error;
  }

  if (result.status === "refused") {
    // The paper stays readable without a relevance note.
    await recordAnalysisRun(supabase, identity, "score", {
      status: "refused",
      run: result.run,
      error: result.explanation ?? "Claude declined to judge this paper.",
    });

    return;
  }

  await recordAnalysisRun(supabase, identity, "score", {
    status: "completed",
    run: result.run,
    output: result.output,
  });

  const { error } = await supabase
    .from("papers")
    .update({
      relevance: {
        ...result.output,
        profile_version: profile.version,
        model: result.run.model,
        prompt_version: result.run.promptVersion,
        scored_at: new Date().toISOString(),
      },
      relevance_label: result.output.label,
      relevance_score: result.output.score,
      relevance_profile_version: profile.version,
      updated_at: new Date().toISOString(),
    })
    .eq("id", paperId);

  if (error) {
    throw new Error(error.message);
  }
}

// Step "notify": emails the report for a paper that has been read. It works
// from what is stored, so it can run in a later attempt than the read.
// Throws when the email could not be sent.
export async function sendPaperReport(
  supabase: SupabaseServerClient,
  paperId: string,
) {
  const { data: paper, error: loadError } = await supabase
    .from("papers")
    .select(`${REPORT_PAPER_COLUMNS}, report_email_sent_at`)
    .eq("id", paperId)
    .maybeSingle();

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

  const report = buildPaperReport(paper);

  if (!report) {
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
    emailResult = await sendPaperReportEmail(report);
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
