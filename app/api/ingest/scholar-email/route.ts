import { extractScholarInboxPaperUrls } from "@/lib/scholar-email";
import { getErrorMessage } from "@/lib/errors";
import { processPaperProcessingJobs } from "@/lib/jobs/paper-processing-jobs";
import {
  decideDigestIngest,
  submitDigestLinks,
} from "@/lib/papers/scholar-digest";
import { submitPaperUrl } from "@/lib/papers/submit-paper";
import { redactSensitiveText } from "@/lib/redact";
import { logAdminAuditEvent } from "@/lib/auth/audit";
import {
  getNonEmptyString,
  invalidJsonResponse,
  missingSupabaseResponse,
} from "@/lib/api/responses";
import {
  createSupabaseServerClient,
  type SupabaseServerClient,
} from "@/lib/supabase/server";

export const runtime = "nodejs";
export const maxDuration = 60;

// Leaves room inside maxDuration to record the outcome and answer.
const LINK_SUBMISSION_BUDGET_MS = 40_000;

type ScholarEmailRequestBody = {
  messageId?: unknown;
  threadId?: unknown;
  subject?: unknown;
  date?: unknown;
  body?: unknown;
};

type IngestedMessageRow = {
  id: string;
  gmail_message_id: string;
  thread_id: string | null;
  status: string;
  created_at: string;
};

const INGESTED_MESSAGE_COLUMNS =
  "id, gmail_message_id, thread_id, status, created_at";

function isAuthorized(request: Request) {
  const secret = process.env.EMAIL_INGEST_SECRET ?? process.env.CRON_SECRET;

  if (!secret && process.env.NODE_ENV !== "production") {
    return true;
  }

  if (!secret) {
    return false;
  }

  const bearerToken = request.headers
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "");

  return bearerToken === secret;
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

async function updateMessageStatus(
  supabase: SupabaseServerClient,
  {
    rowId,
    status,
    paperReferences,
    error,
  }: {
    rowId: string;
    status: "completed" | "failed";
    // Links with the login token removed. Raw digest links are never stored.
    paperReferences?: string[];
    error: string | null;
  },
) {
  await supabase
    .from("gmail_ingested_messages")
    .update({
      status,
      ...(paperReferences ? { paper_urls: paperReferences } : {}),
      error,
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
    .select(INGESTED_MESSAGE_COLUMNS)
    .eq("gmail_message_id", messageId)
    .maybeSingle<IngestedMessageRow>();

  if (existingError) {
    return Response.json(
      { error: "The message could not be checked.", details: existingError.message },
      { status: 500 },
    );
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
      .select(INGESTED_MESSAGE_COLUMNS)
      .single<IngestedMessageRow>();

    if (insertError) {
      return Response.json(
        { error: "The message could not be recorded.", details: insertError.message },
        { status: 500 },
      );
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

  const requestStartedAtMs = Date.now();

  try {
    const results = await submitDigestLinks(
      paperUrls,
      (paperUrl) =>
        submitPaperUrl(supabase, paperUrl, {
          auditSource: "gmail_app_script",
          sourceMessageId: messageId,
          requeueFailed: false,
        }),
      { deadlineMs: requestStartedAtMs + LINK_SUBMISSION_BUDGET_MS },
    );
    const decision = decideDigestIngest(results, {
      firstSeenAtMs: Date.parse(messageRow.created_at),
      nowMs: Date.now(),
    });

    await updateMessageStatus(supabase, {
      rowId: messageRow.id,
      status: decision.messageStatus,
      paperReferences: results.map((result) => result.reference),
      error: decision.error,
    });

    const autoProcessLimit = getAutoProcessLimit();
    let processingResults: Awaited<
      ReturnType<typeof processPaperProcessingJobs>
    > = [];
    let processingError: string | null = null;

    if (autoProcessLimit > 0) {
      try {
        processingResults = await processPaperProcessingJobs(
          supabase,
          autoProcessLimit,
          { source: "gmail_app_script" },
        );
      } catch (error) {
        processingError = getErrorMessage(
          error,
          "The queued papers could not be summarized automatically.",
        );
      }
    }

    const willRetry = decision.messageStatus === "failed";

    await logAdminAuditEvent(supabase, request, {
      action: willRetry ? "gmail_ingest_failed" : "gmail_ingest_completed",
      resourceType: "gmail_message",
      resourceId: messageRow.id,
      metadata: {
        source: "gmail_app_script",
        messageId,
        threadId,
        paperUrlsFound: paperUrls.length,
        papersQueued: decision.papersQueued,
        linksUnresolved: decision.linksUnresolved,
        autoProcessLimit,
        papersProcessed: processingResults.length,
        processingError,
        ...(decision.error ? { error: decision.error } : {}),
      },
    });

    // A non-2xx answer leaves the email unlabelled, so the Gmail script posts
    // it again on its next run.
    return Response.json(
      {
        status: willRetry ? "retry_scheduled" : "completed",
        messageId,
        threadId,
        paperUrlsFound: paperUrls.length,
        papersQueued: decision.papersQueued,
        linksUnresolved: decision.linksUnresolved,
        ...(decision.error ? { error: decision.error } : {}),
        autoProcessLimit,
        papersProcessed: processingResults.length,
        processingResults,
        processingError,
        results,
      },
      { status: decision.httpStatus },
    );
  } catch (error) {
    const errorMessage = redactSensitiveText(
      getErrorMessage(error, "The email could not be ingested."),
    );

    await updateMessageStatus(supabase, {
      rowId: messageRow.id,
      status: "failed",
      error: errorMessage,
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
        error: errorMessage,
      },
    });

    return Response.json(
      {
        error: errorMessage,
        messageId,
        threadId,
        paperUrlsFound: paperUrls.length,
      },
      { status: 500 },
    );
  }
}
