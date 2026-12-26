import { normalizeArxivUrl, type NormalizedArxivPaper } from "@/lib/arxiv";
import { logSystemAuditEvent } from "@/lib/auth/audit";
import { enqueuePaperProcessingJob } from "@/lib/jobs/paper-processing-jobs";
import {
  parseScholarInboxUrl,
  resolveScholarInboxPaperUrl,
} from "@/lib/scholar-inbox/resolve";
import type { SupabaseServerClient } from "@/lib/supabase/server";

type ExistingPaper = {
  id: string;
  arxiv_id: string;
  processing_status: string;
  source_paper_id: string | null;
};

const EXISTING_PAPER_COLUMNS =
  "id, arxiv_id, processing_status, source_paper_id";

type ResolvedSubmittedPaper = NormalizedArxivPaper & {
  source?: "scholar_inbox";
  sourcePaperId?: string;
};

type SubmitPaperOptions = {
  auditSource?: string;
  sourceMessageId?: string | null;
  // Submitting a paper again normally restarts processing that failed. A
  // digest that is merely re-posted must not do that.
  requeueFailed?: boolean;
};

type SubmitPaperResult =
  | { status: "invalid_url"; error: string }
  | {
      status: "accepted" | "already_exists";
      paperId?: string;
      arxivId: string;
      processingStatus?: string;
      jobId?: string;
      url: string;
    };

export async function resolveSubmittedPaperUrl(
  submittedUrl: string,
): Promise<ResolvedSubmittedPaper | null> {
  const arxivPaper = normalizeArxivUrl(submittedUrl);

  if (arxivPaper) {
    return arxivPaper;
  }

  const scholarInboxPaper = await resolveScholarInboxPaperUrl(submittedUrl);

  if (scholarInboxPaper) {
    return scholarInboxPaper;
  }

  return null;
}

async function findScholarInboxPaper(
  supabase: SupabaseServerClient,
  sourcePaperId: string,
) {
  const { data, error } = await supabase
    .from("papers")
    .select(EXISTING_PAPER_COLUMNS)
    .eq("source", "scholar_inbox")
    .eq("source_paper_id", sourcePaperId)
    .maybeSingle<ExistingPaper>();

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

// A paper added by hand has no Scholar Inbox id. When the same paper later
// arrives in a digest, keep the id: it is the only way to refer to the paper
// when talking to Scholar Inbox.
async function rememberScholarInboxId(
  supabase: SupabaseServerClient,
  paper: ExistingPaper,
  resolvedPaper: ResolvedSubmittedPaper,
  { auditSource, sourceMessageId }: Required<
    Pick<SubmitPaperOptions, "auditSource">
  > &
    Pick<SubmitPaperOptions, "sourceMessageId">,
) {
  if (
    resolvedPaper.source !== "scholar_inbox" ||
    !resolvedPaper.sourcePaperId ||
    paper.source_paper_id
  ) {
    return;
  }

  const { error } = await supabase
    .from("papers")
    .update({
      source: resolvedPaper.source,
      source_paper_id: resolvedPaper.sourcePaperId,
      ...(sourceMessageId ? { source_message_id: sourceMessageId } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", paper.id)
    .is("source_paper_id", null);

  if (error) {
    // The submission itself succeeded; a missing id only limits later syncing.
    console.error("Scholar Inbox id could not be stored", {
      paperId: paper.id,
      error: error.message,
    });
    return;
  }

  await logSystemAuditEvent(supabase, {
    action: "paper_source_linked",
    resourceType: "paper",
    resourceId: paper.id,
    metadata: {
      source: auditSource,
      arxivId: paper.arxiv_id,
      sourceType: resolvedPaper.source,
      sourcePaperId: resolvedPaper.sourcePaperId,
    },
  });
}

async function acknowledgeExistingPaper(
  supabase: SupabaseServerClient,
  paper: ExistingPaper,
  {
    auditSource,
    requeueFailed,
  }: Required<Pick<SubmitPaperOptions, "auditSource" | "requeueFailed">>,
): Promise<SubmitPaperResult> {
  const shouldQueue =
    paper.processing_status === "pending" ||
    (requeueFailed && paper.processing_status === "failed");
  const job = shouldQueue
    ? await enqueuePaperProcessingJob(supabase, paper.id, paper.arxiv_id)
    : null;

  await logSystemAuditEvent(supabase, {
    action: "paper_already_exists",
    resourceType: "paper",
    resourceId: paper.id,
    metadata: {
      source: auditSource,
      arxivId: paper.arxiv_id,
      processingStatus: paper.processing_status,
      ...(job ? { jobId: job.id } : {}),
      queuedExisting: Boolean(job),
    },
  });

  return {
    status: "already_exists",
    paperId: paper.id,
    arxivId: paper.arxiv_id,
    processingStatus: paper.processing_status,
    ...(job ? { jobId: job.id } : {}),
    url: `https://arxiv.org/pdf/${paper.arxiv_id}`,
  };
}

export async function submitPaperUrl(
  supabase: SupabaseServerClient,
  submittedUrl: string,
  options: SubmitPaperOptions = {},
): Promise<SubmitPaperResult> {
  const auditSource = options.auditSource ?? "app";
  const requeueFailed = options.requeueFailed ?? true;

  // A Scholar Inbox paper that is already in the library is recognised by its
  // id, without asking Scholar Inbox again.
  const scholarInboxLink = parseScholarInboxUrl(submittedUrl);

  if (scholarInboxLink) {
    const knownPaper = await findScholarInboxPaper(
      supabase,
      scholarInboxLink.paperId,
    );

    if (knownPaper) {
      return acknowledgeExistingPaper(supabase, knownPaper, {
        auditSource,
        requeueFailed,
      });
    }
  }

  const resolvedPaper = await resolveSubmittedPaperUrl(submittedUrl);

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
      status: "invalid_url",
      error: "Please enter a valid arXiv URL or Scholar Inbox paper URL.",
    };
  }

  const { data, error } = await supabase
    .from("papers")
    .insert({
      arxiv_id: resolvedPaper.arxivId,
      url: resolvedPaper.pdfUrl,
      processing_status: "pending",
      processing_model: null,
      source: resolvedPaper.source ?? null,
      source_paper_id: resolvedPaper.sourcePaperId ?? null,
      source_message_id: options.sourceMessageId ?? null,
    })
    .select(EXISTING_PAPER_COLUMNS)
    .single<ExistingPaper>();

  if (error) {
    if (error.code !== "23505") {
      throw new Error(error.message);
    }

    const { data: existingPaper } = await supabase
      .from("papers")
      .select(EXISTING_PAPER_COLUMNS)
      .eq("arxiv_id", resolvedPaper.arxivId)
      .maybeSingle<ExistingPaper>();

    if (!existingPaper) {
      await logSystemAuditEvent(supabase, {
        action: "paper_already_exists",
        resourceType: "paper",
        metadata: {
          source: auditSource,
          arxivId: resolvedPaper.arxivId,
          processingStatus: null,
          queuedExisting: false,
        },
      });

      return {
        status: "already_exists",
        arxivId: resolvedPaper.arxivId,
        url: resolvedPaper.pdfUrl,
      };
    }

    await rememberScholarInboxId(supabase, existingPaper, resolvedPaper, {
      auditSource,
      sourceMessageId: options.sourceMessageId,
    });

    return acknowledgeExistingPaper(supabase, existingPaper, {
      auditSource,
      requeueFailed,
    });
  }

  const job = await enqueuePaperProcessingJob(supabase, data.id, data.arxiv_id);

  await logSystemAuditEvent(supabase, {
    action: "paper_accepted_for_processing",
    resourceType: "paper",
    resourceId: data.id,
    metadata: {
      source: auditSource,
      arxivId: data.arxiv_id,
      jobId: job.id,
      sourceType: resolvedPaper.source ?? "arxiv",
      sourcePaperId: resolvedPaper.sourcePaperId ?? null,
      sourceMessageId: options.sourceMessageId ?? null,
    },
  });

  return {
    status: "accepted",
    paperId: data.id,
    arxivId: data.arxiv_id,
    processingStatus: data.processing_status,
    jobId: job.id,
    url: resolvedPaper.pdfUrl,
  };
}
