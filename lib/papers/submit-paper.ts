import { normalizeArxivUrl, type NormalizedArxivPaper } from "../arxiv.ts";
import { logSystemAuditEvent } from "../auth/audit.ts";
import { resolveScholarInboxPaperUrl } from "../scholar-inbox.ts";
import type { SupabaseServerClient } from "../supabase/server.ts";

type ResolvedSubmittedPaper = NormalizedArxivPaper & {
  source?: "scholar_inbox";
  sourcePaperId?: string;
};

type SubmitPaperOptions = {
  auditSource?: string;
  sourceMessageId?: string | null;
  signal?: AbortSignal;
};

async function resolveSubmittedPaperUrl(
  submittedUrl: string,
  signal?: AbortSignal,
): Promise<ResolvedSubmittedPaper | null> {
  const arxivPaper = normalizeArxivUrl(submittedUrl);

  if (arxivPaper) {
    return arxivPaper;
  }

  const scholarInboxPaper = await resolveScholarInboxPaperUrl(submittedUrl, {
    signal,
  });

  if (scholarInboxPaper) {
    return scholarInboxPaper;
  }

  return null;
}

export async function submitPaperUrl(
  supabase: SupabaseServerClient,
  submittedUrl: string,
  options: SubmitPaperOptions = {},
) {
  const resolvedPaper = await resolveSubmittedPaperUrl(
    submittedUrl,
    options.signal,
  );
  const auditSource = options.auditSource ?? "app";

  if (!resolvedPaper) {
    await logSystemAuditEvent(supabase, {
      action: "paper_submission_rejected",
      resourceType: "paper",
      metadata: {
        source: auditSource,
        reason: "invalid_url",
      },
    });

    return {
      status: "invalid_url" as const,
      error: "Please enter a valid arXiv URL or Scholar Inbox paper URL.",
    };
  }

  const { data, error } = await supabase.rpc("submit_paper_and_enqueue", {
    p_arxiv_id: resolvedPaper.arxivId,
    p_url: resolvedPaper.pdfUrl,
    ...(resolvedPaper.source ? { p_source: resolvedPaper.source } : {}),
    ...(resolvedPaper.sourcePaperId
      ? { p_source_paper_id: resolvedPaper.sourcePaperId }
      : {}),
    ...(options.sourceMessageId
      ? { p_source_message_id: options.sourceMessageId }
      : {}),
  });

  if (error) {
    throw new Error(error.message);
  }

  const transaction = data?.[0];

  if (!transaction) {
    throw new Error("The paper submission returned no result.");
  }

  if (!transaction.created) {
    await logSystemAuditEvent(supabase, {
      action: "paper_already_exists",
      resourceType: "paper",
      resourceId: transaction.paper_id,
      metadata: {
        source: auditSource,
        arxivId: transaction.arxiv_id,
        processingStatus: transaction.processing_status,
        jobId: transaction.job_id,
        queuedExisting: transaction.queued,
      },
    });

    return {
      status: "already_exists" as const,
      paperId: transaction.paper_id,
      arxivId: transaction.arxiv_id,
      processingStatus: transaction.processing_status,
      ...(transaction.job_id ? { jobId: transaction.job_id } : {}),
      url: resolvedPaper.pdfUrl,
    };
  }

  if (!transaction.job_id) {
    throw new Error("The accepted paper was not queued for processing.");
  }

  await logSystemAuditEvent(supabase, {
    action: "paper_accepted_for_processing",
    resourceType: "paper",
    resourceId: transaction.paper_id,
    metadata: {
      source: auditSource,
      arxivId: transaction.arxiv_id,
      jobId: transaction.job_id,
      sourceType: resolvedPaper.source ?? "arxiv",
      sourcePaperId: resolvedPaper.sourcePaperId ?? null,
      sourceMessageId: options.sourceMessageId ?? null,
    },
  });

  return {
    status: "accepted" as const,
    paperId: transaction.paper_id,
    arxivId: transaction.arxiv_id,
    processingStatus: transaction.processing_status,
    jobId: transaction.job_id,
    url: resolvedPaper.pdfUrl,
  };
}
