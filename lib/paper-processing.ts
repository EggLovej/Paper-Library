import { GoogleGenAI } from "@google/genai";

import generationConfig from "../config/paper-generation.json" with { type: "json" };

import { logSystemAuditEvent } from "./auth/audit.ts";
import {
  ReportEmailDeliveryError,
  sendPaperReportEmail,
} from "./email/paper-report.ts";
import {
  fetchExternalResource,
  invalidExternalResponseError,
  runExternalOperation,
} from "./external-request.ts";
import { getSanitizedErrorDiagnostic } from "./errors.ts";
import { formatModelName } from "./model-names.ts";
import { recordPaperGenerationRun } from "./paper-generation-runs.ts";
import {
  classifyPaperProcessingError,
  PermanentPaperProcessingError,
} from "./paper-processing-errors.ts";
import {
  PAPER_SUMMARY_PROMPT_TEXT,
  PAPER_SUMMARY_PROMPT_VERSION,
  PAPER_SUMMARY_RESPONSE_SCHEMA,
  type PaperSummary,
} from "./paper-summary-prompt.ts";
import type { SupabaseServerClient } from "./supabase/server.ts";

export const ARXIV_PDF_TIMEOUT_MS = 30_000;
export const ARXIV_PDF_MAX_BYTES = 20 * 1024 * 1024;
export const GEMINI_TIMEOUT_MS = 120_000;

function getGeminiApiKey() {
  return (
    process.env.GEMINI_API_KEY ??
    process.env.GOOGLE_API_KEY ??
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ??
    null
  );
}

function getGeminiModel() {
  return process.env.GEMINI_MODEL ?? generationConfig.defaultModel;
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

async function summarizePaper(arxivId: string, signal?: AbortSignal) {
  const apiKey = getGeminiApiKey();

  if (!apiKey) {
    throw new PermanentPaperProcessingError(
      "Gemini is not configured. Add GEMINI_API_KEY to .env.local.",
    );
  }

  const { body: pdfBytes } = await fetchExternalResource(
    `https://arxiv.org/pdf/${arxivId}`,
    {
      headers: {
        Accept: "application/pdf",
        "User-Agent": "ArXivSieve/0.1",
      },
    },
    {
      service: "arxiv",
      timeoutMs: ARXIV_PDF_TIMEOUT_MS,
      signal,
      maxBytes: ARXIV_PDF_MAX_BYTES,
      allowedContentTypes: ["application/pdf"],
    },
  );
  const pdfBuffer = Buffer.from(pdfBytes);
  const ai = new GoogleGenAI({ apiKey });
  const model = getGeminiModel();

  const response = await runExternalOperation(
    "gemini",
    { timeoutMs: GEMINI_TIMEOUT_MS, signal },
    (signal) =>
      ai.models.generateContent({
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
          httpOptions: { timeout: GEMINI_TIMEOUT_MS },
          abortSignal: signal,
        },
      }),
  );

  return {
    model,
    summary: parseJsonResponse(response.text),
  };
}

export type PaperProcessingLease = {
  jobId: string;
  paperId: string;
  arxivId: string;
  claimToken: string;
};

export type PaperProcessingCollaborators = {
  summarize?: typeof summarizePaper;
  sendReport?: typeof sendPaperReportEmail;
  recordGeneration?: typeof recordPaperGenerationRun;
  logAudit?: typeof logSystemAuditEvent;
  signal?: AbortSignal;
};

const DELIVERY_ACTIONS = [
  "send",
  "already_sent",
  "already_skipped",
  "already_failed",
  "reconciliation_required",
  "lease_lost",
  "generation_not_accepted",
] as const;

type PrepareDeliveryAction = (typeof DELIVERY_ACTIONS)[number];

type PrepareDeliveryRow = {
  action: PrepareDeliveryAction;
  idempotency_key: string | null;
};

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function parseStoredPaperSummary(value: unknown): PaperSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const summary = value as Record<string, unknown>;
  const nullableStrings = [summary.title, summary.abstract];
  const strings = [
    summary.overview,
    summary.overview_easy,
    summary.overview_caveman,
    summary.main_contributions,
    summary.main_contributions_easy,
    summary.main_contributions_caveman,
    summary.prior_work_delta,
    summary.prior_work_delta_easy,
    summary.prior_work_delta_caveman,
  ];

  if (
    nullableStrings.some(
      (item) => item !== null && typeof item !== "string",
    ) ||
    strings.some((item) => typeof item !== "string") ||
    !isStringArray(summary.authors) ||
    !isStringArray(summary.project_ideas)
  ) {
    return null;
  }

  return summary as PaperSummary;
}

function isPrepareDeliveryAction(value: string): value is PrepareDeliveryAction {
  return DELIVERY_ACTIONS.some((action) => action === value);
}

async function beginAttempt(
  supabase: SupabaseServerClient,
  lease: PaperProcessingLease,
) {
  const { data, error } = await supabase.rpc("begin_paper_processing_attempt", {
    p_job_id: lease.jobId,
    p_claim_token: lease.claimToken,
  });

  if (error) {
    throw new Error(error.message);
  }

  const row = data?.[0];

  if (!row) {
    return null;
  }

  const acceptedOutput = row.accepted_generation_run_id
    ? parseStoredPaperSummary(row.accepted_output)
    : null;

  if (row.accepted_generation_run_id && !acceptedOutput) {
    throw new Error("The accepted generation output is malformed.");
  }

  return {
    lease_active: row.lease_active,
    accepted_generation_run_id: row.accepted_generation_run_id ?? null,
    accepted_output: acceptedOutput,
    accepted_model: row.accepted_model ?? null,
  };
}

async function acceptGeneration(
  supabase: SupabaseServerClient,
  lease: PaperProcessingLease,
  generationRunId: string,
  summary: PaperSummary,
  model: string,
) {
  const { data, error } = await supabase.rpc("accept_paper_generation_run", {
    p_job_id: lease.jobId,
    p_claim_token: lease.claimToken,
    p_generation_run_id: generationRunId,
    p_authors: summary.authors,
    p_summary_overview: summary.overview,
    p_summary_overview_easy: summary.overview_easy,
    p_summary_overview_caveman: summary.overview_caveman,
    p_summary_contributions: summary.main_contributions,
    p_summary_contributions_easy: summary.main_contributions_easy,
    p_summary_contributions_caveman: summary.main_contributions_caveman,
    p_summary_prior_work_delta: summary.prior_work_delta,
    p_summary_prior_work_delta_easy: summary.prior_work_delta_easy,
    p_summary_prior_work_delta_caveman: summary.prior_work_delta_caveman,
    p_summary_project_ideas: summary.project_ideas,
    p_processing_model: model,
    ...(summary.title === null ? {} : { p_title: summary.title }),
    ...(summary.abstract === null ? {} : { p_abstract: summary.abstract }),
  });

  if (error) {
    throw new Error(error.message);
  }

  return data === true;
}

async function prepareDelivery(
  supabase: SupabaseServerClient,
  lease: PaperProcessingLease,
  generationRunId: string,
) {
  const { data, error } = await supabase.rpc("prepare_paper_report_delivery", {
    p_job_id: lease.jobId,
    p_claim_token: lease.claimToken,
    p_generation_run_id: generationRunId,
  });

  if (error) {
    throw new Error(error.message);
  }

  const row = data?.[0];

  if (!row || !isPrepareDeliveryAction(row.action)) {
    throw new Error("The report delivery returned an invalid action.");
  }

  return {
    action: row.action,
    idempotency_key: row.idempotency_key ?? null,
  } satisfies PrepareDeliveryRow;
}

async function finalizeDelivery(
  supabase: SupabaseServerClient,
  lease: PaperProcessingLease,
  input: {
    status: "sent" | "skipped" | "failed" | "unknown";
    providerEmailId?: string | null;
    error?: string | null;
  },
) {
  const { data, error } = await supabase.rpc(
    "finalize_paper_report_delivery",
    {
      p_job_id: lease.jobId,
      p_claim_token: lease.claimToken,
      p_status: input.status,
      ...(input.providerEmailId == null
        ? {}
        : { p_provider_email_id: input.providerEmailId }),
      ...(input.error == null ? {} : { p_error: input.error }),
    },
  );

  if (error) {
    throw new Error(error.message);
  }

  return data === true;
}

export async function processPaper(
  supabase: SupabaseServerClient,
  lease: PaperProcessingLease,
  collaborators: PaperProcessingCollaborators = {},
) {
  const { paperId, arxivId } = lease;
  const attempt = await beginAttempt(supabase, lease);

  if (!attempt?.lease_active) {
    return { status: "lease_lost" as const, generationRunId: null };
  }

  const generationStartedAt = Date.now();
  let generationStarted = false;
  let generationRunId: string | null = attempt.accepted_generation_run_id;
  let model = attempt.accepted_model ?? getGeminiModel();

  try {
    let summary = attempt.accepted_output;

    if (!generationRunId || !summary) {
      generationStarted = true;
      const generation = await (collaborators.summarize ?? summarizePaper)(
        arxivId,
        collaborators.signal,
      );
      summary = generation.summary;
      model = generation.model;

      const generationRun = await (
        collaborators.recordGeneration ?? recordPaperGenerationRun
      )(supabase, {
        jobId: lease.jobId,
        claimToken: lease.claimToken,
        paperId,
        arxivId,
        model,
        promptVersion: PAPER_SUMMARY_PROMPT_VERSION,
        promptText: PAPER_SUMMARY_PROMPT_TEXT,
        status: "completed",
        acceptanceStatus: "pending",
        output: summary,
        latencyMs: Date.now() - generationStartedAt,
      });
      generationRunId = generationRun.runId;

      if (!generationRunId) {
        throw new Error(
          generationRun.error ?? "The generation result could not be recorded.",
        );
      }

      const accepted = await acceptGeneration(
        supabase,
        lease,
        generationRunId,
        summary,
        model,
      );

      if (!accepted) {
        return { status: "lease_lost" as const, generationRunId };
      }
    }

    let reportEmail:
      | { status: "sent"; id: string | null }
      | { status: "skipped" }
      | { status: "failed"; error: string }
      | { status: "unknown"; error: string } = { status: "skipped" };

    const delivery = await prepareDelivery(
      supabase,
      lease,
      generationRunId,
    );

    if (!delivery || delivery.action === "lease_lost") {
      return { status: "lease_lost" as const, generationRunId };
    }

    if (delivery.action === "generation_not_accepted") {
      throw new Error("The generation result was not accepted for delivery.");
    }

    if (delivery.action === "send") {
      if (!delivery.idempotency_key) {
        throw new Error("The report delivery has no idempotency key.");
      }

      try {
        const emailResult = await (
          collaborators.sendReport ?? sendPaperReportEmail
        )({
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
        }, {
          idempotencyKey: delivery.idempotency_key,
          signal: collaborators.signal,
        });

        if (emailResult.status === "sent") {
          const finalized = await finalizeDelivery(supabase, lease, {
            status: "sent",
            providerEmailId: emailResult.id ?? null,
          });

          if (!finalized) {
            return { status: "lease_lost" as const, generationRunId };
          }

          reportEmail = { status: "sent", id: emailResult.id ?? null };

          await (collaborators.logAudit ?? logSystemAuditEvent)(supabase, {
            action: "paper_report_email_sent",
            resourceType: "paper",
            resourceId: paperId,
            metadata: {
              source: "queue_runner",
              arxivId,
              model,
              emailId: emailResult.id ?? null,
              jobId: lease.jobId,
            },
          });
        } else {
          const finalized = await finalizeDelivery(supabase, lease, {
            status: "skipped",
          });

          if (!finalized) {
            return { status: "lease_lost" as const, generationRunId };
          }

          reportEmail = { status: "skipped" };
          await (collaborators.logAudit ?? logSystemAuditEvent)(supabase, {
            action: "paper_report_email_skipped",
            resourceType: "paper",
            resourceId: paperId,
            metadata: {
              source: "queue_runner",
              arxivId,
              model,
              reason: "email_not_configured",
              jobId: lease.jobId,
            },
          });
        }
      } catch (emailError) {
        const emailDiagnostic = getSanitizedErrorDiagnostic(emailError);
        const emailErrorMessage = emailDiagnostic.message;
        const deliveryUnknown =
          emailError instanceof ReportEmailDeliveryError &&
          emailError.deliveryUnknown;
        const finalized = await finalizeDelivery(supabase, lease, {
          status: deliveryUnknown ? "unknown" : "failed",
          error: emailErrorMessage,
        });

        if (!finalized) {
          return { status: "lease_lost" as const, generationRunId };
        }

        reportEmail = deliveryUnknown
          ? { status: "unknown", error: emailErrorMessage }
          : { status: "failed", error: emailErrorMessage };

        await (collaborators.logAudit ?? logSystemAuditEvent)(supabase, {
          action: deliveryUnknown
            ? "paper_report_email_delivery_unknown"
            : "paper_report_email_failed",
          resourceType: "paper",
          resourceId: paperId,
          metadata: {
            source: "queue_runner",
            arxivId,
            model,
            error: emailErrorMessage,
            code: emailDiagnostic.code ?? null,
            status: emailDiagnostic.status ?? null,
            retryable: emailDiagnostic.retryable ?? null,
            jobId: lease.jobId,
          },
        });
      }
    } else if (delivery.action === "already_sent") {
      reportEmail = { status: "sent", id: null };
    } else if (delivery.action === "already_skipped") {
      reportEmail = { status: "skipped" };
    } else {
      const error =
        delivery.action === "reconciliation_required"
          ? "Email delivery is awaiting reconciliation; it was not retried automatically."
          : "The previous email delivery failed; it was not retried automatically.";

      if (delivery.action === "reconciliation_required") {
        const finalized = await finalizeDelivery(supabase, lease, {
          status: "unknown",
          error,
        });

        if (!finalized) {
          return { status: "lease_lost" as const, generationRunId };
        }
      }

      reportEmail =
        delivery.action === "reconciliation_required"
          ? { status: "unknown", error }
          : { status: "failed", error };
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
    const diagnostic = getSanitizedErrorDiagnostic(error);

    if (generationStarted && !generationRunId) {
      const generationRun = await (
        collaborators.recordGeneration ?? recordPaperGenerationRun
      )(supabase, {
        jobId: lease.jobId,
        claimToken: lease.claimToken,
        paperId,
        arxivId,
        model,
        promptVersion: PAPER_SUMMARY_PROMPT_VERSION,
        promptText: PAPER_SUMMARY_PROMPT_TEXT,
        status: "failed",
        acceptanceStatus: "discarded",
        latencyMs: Date.now() - generationStartedAt,
        error: message,
      });
      generationRunId = generationRun.runId;
    }

    return {
      status: "failed" as const,
      error: message,
      retryable: failure.retryable,
      errorCode:
        typeof diagnostic.code === "string"
          ? diagnostic.code
          : "PAPER_PROCESSING_FAILED",
      generationRunId,
    };
  }
}
