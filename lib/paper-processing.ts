import { readPaperWithClaude, scorePaperWithClaude } from "./analysis/claude";
import { readPaperWithGemini } from "./analysis/gemini";
import {
  getClaudeModel,
  getDefaultAnalysisModel,
  getProviderOfModel,
  isClaudeConfigured,
} from "./analysis/models";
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
import { StoredBriefSchema, type Brief } from "./analysis/schema";
import { fetchArxivMetadata } from "./arxiv-metadata";
import { downloadArxivPdf } from "./arxiv-pdf";
import { logSystemAuditEvent } from "./auth/audit";
import {
  REPORT_PAPER_COLUMNS,
  buildPaperReport,
  sendPaperReportEmail,
} from "./email/paper-report";
import { getErrorMessage } from "./errors";
import { formatModelName } from "./model-names";
import {
  PaperRefusedError,
  PermanentPaperProcessingError,
} from "./paper-processing-errors";
import type { SupabaseServerClient } from "./supabase/server";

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
  const parsed = StoredBriefSchema.safeParse(value);

  return parsed.success ? parsed.data : null;
}

// Has one model read the paper and stores its brief. Returns whether the
// brief became the paper's primary analysis (see store_paper_analysis).
async function readPaperIntoBrief(
  supabase: SupabaseServerClient,
  identity: PaperIdentity,
  model: string,
) {
  const { paperId, arxivId } = identity;
  const provider = getProviderOfModel(model);

  if (!provider) {
    throw new PermanentPaperProcessingError(
      `No reader is set up for the model ${model}.`,
    );
  }

  const metadata = await loadPaperMetadata(supabase, identity);
  const pdf = await downloadArxivPdf(arxivId);
  const knownTags = await loadKnownTags(supabase);
  const input = {
    pdf,
    arxivId,
    title: metadata.title,
    authors: metadata.authors,
    knownTags,
  };
  const startedAt = Date.now();
  let result: Awaited<ReturnType<typeof readPaperWithClaude>>;

  try {
    result =
      provider === "claude"
        ? await readPaperWithClaude(input, { model })
        : await readPaperWithGemini(input, { model });
  } catch (error) {
    await recordAnalysisRun(supabase, identity, "read", {
      status: "failed",
      error: getErrorMessage(error, "Unknown error."),
      model,
      promptVersion: READ_PROMPT_VERSION,
      promptText: READ_SYSTEM_PROMPT,
      latencyMs: Date.now() - startedAt,
    });

    throw error;
  }

  if (result.status === "refused") {
    const message = `${formatModelName(model)} declined to read this paper${result.category ? ` (${result.category})` : ""}.`;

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

  // Stored under the model that was asked for. The answer may name a dated
  // version of it, which would count as a different model the next time.
  const { data: becamePrimary, error } = await supabase.rpc(
    "store_paper_analysis",
    {
      p_paper_id: paperId,
      p_model: model,
      p_brief: result.output,
      p_prompt_version: result.run.promptVersion,
      p_tags: result.output.tags,
      p_prefer_primary: model === getDefaultAnalysisModel(),
    },
  );

  if (error) {
    throw new Error(error.message);
  }

  return Boolean(becamePrimary);
}

// Step "read": downloads the PDF, has the model read it and stores the
// result. Without a named model the default one reads. Throws when it fails;
// the queue decides between another attempt and giving up.
export async function readPaper(
  supabase: SupabaseServerClient,
  paperId: string,
  arxivId: string,
  model: string | null = null,
) {
  await supabase
    .from("papers")
    .update({
      processing_status: "processing",
      processing_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", paperId);

  return readPaperIntoBrief(
    supabase,
    { paperId, arxivId },
    model ?? getDefaultAnalysisModel(),
  );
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

// Step "score": judges a paper's primary brief against the owner's interest
// profile and stores the result. It works from the stored brief, so it never
// reads a PDF and can run again whenever the profile changes. Claude does the
// judging whichever model wrote the brief. Papers without a brief, a library
// without a profile, and a paper whose relevance is already up to date are
// left as they are.
function hasPlainReason(relevance: unknown) {
  return (
    typeof relevance === "object" &&
    relevance !== null &&
    "reason_plain" in relevance &&
    typeof relevance.reason_plain === "string" &&
    relevance.reason_plain.length > 0
  );
}

export async function scorePaper(
  supabase: SupabaseServerClient,
  paperId: string,
) {
  if (!isClaudeConfigured()) {
    return;
  }

  const { data: paper, error: loadError } = await supabase
    .from("papers")
    .select(
      "id, arxiv_id, title, authors, brief, relevance, relevance_label, relevance_profile_version",
    )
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

  // A new primary brief clears the relevance, and a changed profile raises
  // the version, so a match here means there is nothing new to judge. A note
  // from before the plain-English reason existed is written again.
  if (
    paper.relevance_label &&
    paper.relevance_profile_version === profile.version &&
    hasPlainReason(paper.relevance)
  ) {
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
