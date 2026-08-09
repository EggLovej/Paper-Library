import { extractScholarInboxPaperUrls } from "@/lib/scholar-email";
import { processPaperProcessingJobs } from "@/lib/jobs/paper-processing-jobs";
import { getPublicPaperProcessingResult } from "@/lib/jobs/paper-processing-result";
import { runScholarEmailPaperPipeline } from "@/lib/papers/scholar-email-pipeline";
import { submitPaperUrl } from "@/lib/papers/submit-paper";
import { logAdminAuditEvent } from "@/lib/auth/audit";
import { isBearerTokenAuthorized } from "@/lib/auth/admin";
import {
  getNonEmptyString,
  getSafeApiError,
  invalidJsonResponse,
  missingSupabaseResponse,
  safeApiErrorResponse,
} from "@/lib/api/responses";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSanitizedErrorDiagnostic } from "@/lib/errors";

export const runtime = "nodejs";
export const maxDuration = 300;
const MAX_PAPERS_PER_EMAIL = 10;

type ScholarEmailRequestBody = {
  messageId?: unknown;
  threadId?: unknown;
  subject?: unknown;
  date?: unknown;
  body?: unknown;
};

function isAuthorized(request: Request) {
  const secret = process.env.EMAIL_INGEST_SECRET ?? process.env.CRON_SECRET;

  if (!secret && process.env.NODE_ENV !== "production") {
    return true;
  }

  return isBearerTokenAuthorized(request, secret);
}

function parseDate(value: string | null) {
  if (!value) {
    return null;
  }

  const parsed = new Date(value);

  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed.toISOString();
}

function getAutoProcessLimit() {
  const rawLimit = process.env.EMAIL_INGEST_AUTO_PROCESS_LIMIT ?? "1";
  const parsedLimit = Number(rawLimit);

  if (!Number.isInteger(parsedLimit)) {
    return 1;
  }

  return Math.min(Math.max(parsedLimit, 0), 3);
}

async function updateMessageStatus({
  rowId,
  status,
  paperUrls,
  error,
}: {
  rowId: string;
  status: "completed" | "failed";
  paperUrls?: string[];
  error?: unknown;
}) {
  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return;
  }

  await supabase
    .from("gmail_ingested_messages")
    .update({
      status,
      ...(paperUrls ? { paper_urls: paperUrls } : {}),
      error:
        status === "failed"
          ? getSanitizedErrorDiagnostic(error).message
          : null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", rowId);
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  let body: ScholarEmailRequestBody;

  try {
    body = (await request.json()) as ScholarEmailRequestBody;
  } catch {
    return invalidJsonResponse();
  }

  const messageId = getNonEmptyString(body.messageId);
  const threadId = getNonEmptyString(body.threadId);
  const emailBody = getNonEmptyString(body.body);

  if (!messageId || !emailBody) {
    return Response.json(
      { error: "Please provide messageId and body." },
      { status: 400 },
    );
  }

  const { data: existingMessage, error: existingError } = await supabase
    .from("gmail_ingested_messages")
    .select("id, gmail_message_id, thread_id, status")
    .eq("gmail_message_id", messageId)
    .maybeSingle();

  if (existingError) {
    return safeApiErrorResponse(existingError, {
      context: "check ingested Gmail message",
      fallbackCode: "INGEST_MESSAGE_CHECK_FAILED",
      fallbackMessage: "The message could not be checked.",
    });
  }

  if (existingMessage?.status === "completed") {
    if (threadId && !existingMessage.thread_id) {
      await supabase
        .from("gmail_ingested_messages")
        .update({ thread_id: threadId, updated_at: new Date().toISOString() })
        .eq("id", existingMessage.id);
    }

    return Response.json({
      status: "already_ingested",
      messageId,
      threadId,
      papersQueued: 0,
      paperUrlsFound: 0,
    });
  }

  let messageRow = existingMessage;

  if (!messageRow) {
    const { data: insertedMessage, error: insertError } = await supabase
      .from("gmail_ingested_messages")
      .insert({
        gmail_message_id: messageId,
        thread_id: threadId,
        subject: getNonEmptyString(body.subject),
        received_at: parseDate(getNonEmptyString(body.date)),
        status: "processing",
      })
      .select("id, gmail_message_id, thread_id, status")
      .single();

    if (insertError) {
      return safeApiErrorResponse(insertError, {
        context: "record ingested Gmail message",
        fallbackCode: "INGEST_MESSAGE_RECORD_FAILED",
        fallbackMessage: "The message could not be recorded.",
      });
    }

    messageRow = insertedMessage;
  } else if (threadId && !messageRow.thread_id) {
    await supabase
      .from("gmail_ingested_messages")
      .update({ thread_id: threadId, updated_at: new Date().toISOString() })
      .eq("id", messageRow.id);
    messageRow = { ...messageRow, thread_id: threadId };
  }

  const paperUrls = extractScholarInboxPaperUrls(emailBody);

  if (paperUrls.length > MAX_PAPERS_PER_EMAIL) {
    const error = new Error(
      `The email contained ${paperUrls.length} paper links; the limit is ${MAX_PAPERS_PER_EMAIL}.`,
    );

    await updateMessageStatus({
      rowId: messageRow.id,
      status: "failed",
      error,
    });
    await logAdminAuditEvent(supabase, request, {
      action: "gmail_ingest_failed",
      resourceType: "gmail_message",
      resourceId: messageRow.id,
      metadata: {
        source: "gmail_app_script",
        messageId,
        threadId,
        reason: "paper_limit_exceeded",
        paperUrlsFound: paperUrls.length,
        paperLimit: MAX_PAPERS_PER_EMAIL,
      },
    });

    return Response.json(
      {
        error: `An email can contain at most ${MAX_PAPERS_PER_EMAIL} paper links.`,
        code: "EMAIL_PAPER_LIMIT_EXCEEDED",
      },
      { status: 413 },
    );
  }

  await logAdminAuditEvent(supabase, request, {
    action: "gmail_ingest_received",
    resourceType: "gmail_message",
    resourceId: messageRow.id,
    metadata: {
      source: "gmail_app_script",
      messageId,
      threadId,
      subject: getNonEmptyString(body.subject),
      paperUrlsFound: paperUrls.length,
    },
  });

  try {
    const autoProcessLimit = getAutoProcessLimit();
    const pipeline = await runScholarEmailPaperPipeline({
      paperUrls,
      autoProcessLimit,
      submitPaper: (paperUrl) =>
        submitPaperUrl(supabase, paperUrl, {
          auditSource: "gmail_app_script",
          sourceMessageId: messageId,
          signal: request.signal,
        }),
      processJobs: (limit) =>
        processPaperProcessingJobs(supabase, limit, {
          source: "gmail_app_script",
          signal: request.signal,
        }),
    });

    await updateMessageStatus({
      rowId: messageRow.id,
      status: "completed",
      paperUrls,
    });

    await logAdminAuditEvent(supabase, request, {
      action: "gmail_ingest_completed",
      resourceType: "gmail_message",
      resourceId: messageRow.id,
      metadata: {
        source: "gmail_app_script",
        messageId,
        threadId,
        paperUrlsFound: paperUrls.length,
        papersQueued: pipeline.papersQueued,
        autoProcessLimit,
        papersProcessed: pipeline.processingResults.length,
        processingError: pipeline.processingError,
      },
    });

    const publicProcessingError = pipeline.processingError
      ? "One or more queued papers could not be processed."
      : null;

    return Response.json({
      status: "completed",
      messageId,
      threadId,
      paperUrlsFound: paperUrls.length,
      papersQueued: pipeline.papersQueued,
      autoProcessLimit,
      papersProcessed: pipeline.processingResults.length,
      processingResults: pipeline.processingResults.map(
        getPublicPaperProcessingResult,
      ),
      processingError: publicProcessingError,
      results: pipeline.submissions,
    });
  } catch (error) {
    await updateMessageStatus({
      rowId: messageRow.id,
      status: "failed",
      error,
    });

    await logAdminAuditEvent(supabase, request, {
      action: "gmail_ingest_failed",
      resourceType: "gmail_message",
      resourceId: messageRow.id,
      metadata: {
        source: "gmail_app_script",
        messageId,
        threadId,
        paperUrlsFound: paperUrls.length,
        error: getSanitizedErrorDiagnostic(error).message,
      },
    });

    const safeError = getSafeApiError(error, {
      context: "ingest Scholar Inbox email",
      fallbackCode: "EMAIL_INGEST_FAILED",
      fallbackMessage: "The email could not be ingested.",
      upstreamMessage:
        "A linked paper source could not be reached. Please try again.",
    });

    return Response.json(
      {
        ...safeError.body,
        messageId,
        threadId,
        paperUrlsFound: paperUrls.length,
      },
      { status: safeError.status },
    );
  }
}
