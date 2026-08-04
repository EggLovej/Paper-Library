import {
  getNonEmptyString,
  getSafeApiError,
  invalidJsonResponse,
  missingSupabaseResponse,
} from "@/lib/api/responses";
import { isBearerTokenAuthorized } from "@/lib/auth/admin";
import { logSystemAuditEvent } from "@/lib/auth/audit";
import { isPaperRating, type PaperRating } from "@/lib/paper-ratings";
import { submitPaperUrl } from "@/lib/papers/submit-paper";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const maxDuration = 60;

type ExtensionPaperRequestBody = {
  url?: unknown;
  rating?: unknown;
};

function getCorsHeaders(request: Request) {
  const origin = request.headers.get("origin");

  if (!origin?.startsWith("chrome-extension://")) {
    return new Headers();
  }

  return new Headers({
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  });
}

function getResponseHeaders(request: Request, initHeaders?: HeadersInit) {
  const headers = new Headers(initHeaders);

  for (const [key, value] of getCorsHeaders(request)) {
    headers.set(key, value);
  }

  return headers;
}

function jsonResponse(
  request: Request,
  body: Record<string, unknown>,
  init?: ResponseInit,
) {
  return Response.json(body, {
    ...init,
    headers: getResponseHeaders(request, init?.headers),
  });
}

async function applyInitialRating({
  paperId,
  rating,
}: {
  paperId: string;
  rating: PaperRating;
}) {
  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return { error: new Error("Supabase client is unavailable.") };
  }

  const { data, error } = await supabase
    .from("papers")
    .update({
      rating,
      updated_at: new Date().toISOString(),
    })
    .eq("id", paperId)
    .select("id, rating")
    .maybeSingle();

  if (error) {
    return { error };
  }

  if (!data) {
    return { error: new Error("Paper not found after rating update.") };
  }

  await logSystemAuditEvent(supabase, {
    action: "paper_rating_updated",
    resourceType: "paper",
    resourceId: paperId,
    metadata: {
      rating: data.rating,
      source: "chrome_extension",
    },
  });

  return { paper: data };
}

export async function OPTIONS(request: Request) {
  return new Response(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

export async function POST(request: Request) {
  if (!isBearerTokenAuthorized(request, process.env.EXTENSION_API_SECRET)) {
    return jsonResponse(request, { error: "Unauthorized." }, { status: 401 });
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    const response = missingSupabaseResponse();
    const payload = (await response.json()) as Record<string, unknown>;

    return jsonResponse(request, payload, { status: response.status });
  }

  let body: ExtensionPaperRequestBody;

  try {
    body = (await request.json()) as ExtensionPaperRequestBody;
  } catch {
    const response = invalidJsonResponse();
    const payload = await response.json();

    return jsonResponse(request, payload, { status: response.status });
  }

  const submittedUrl = getNonEmptyString(body.url);

  if (!submittedUrl) {
    return jsonResponse(
      request,
      { error: "Please provide an arXiv URL." },
      { status: 400 },
    );
  }

  if (
    body.rating !== null &&
    body.rating !== undefined &&
    !isPaperRating(body.rating)
  ) {
    return jsonResponse(
      request,
      { error: "Please provide a valid rating." },
      { status: 400 },
    );
  }

  try {
    const result = await submitPaperUrl(supabase, submittedUrl, {
      auditSource: "chrome_extension",
      signal: request.signal,
    });

    if (result.status === "invalid_url") {
      return jsonResponse(request, { error: result.error }, { status: 400 });
    }

    if (!result.paperId) {
      return jsonResponse(
        request,
        { error: "The paper was recognized, but its database row could not be found." },
        { status: 500 },
      );
    }

    let rating: PaperRating | null = null;

    if (isPaperRating(body.rating)) {
      const ratingResult = await applyInitialRating({
        paperId: result.paperId,
        rating: body.rating,
      });

      if ("error" in ratingResult) {
        const safeError = getSafeApiError(ratingResult.error, {
          context: "apply Chrome extension paper rating",
          fallbackCode: "PAPER_RATING_FAILED",
          fallbackMessage:
            "The paper was added, but its rating could not be saved.",
        });

        return jsonResponse(
          request,
          safeError.body,
          { status: safeError.status },
        );
      }

      rating = isPaperRating(ratingResult.paper.rating)
        ? ratingResult.paper.rating
        : null;
    }

    return jsonResponse(
      request,
      {
        status: result.status,
        paperId: result.paperId,
        arxivId: result.arxivId,
        processingStatus: result.processingStatus,
        jobId: result.jobId,
        rating,
        url: result.url,
      },
      { status: result.status === "accepted" ? 202 : 200 },
    );
  } catch (error) {
    const safeError = getSafeApiError(error, {
      context: "submit paper from Chrome extension",
      fallbackCode: "PAPER_SUBMISSION_FAILED",
      fallbackMessage: "The paper could not be submitted.",
      upstreamMessage: "The paper source could not be reached. Please try again.",
    });

    return jsonResponse(
      request,
      safeError.body,
      { status: safeError.status },
    );
  }
}
