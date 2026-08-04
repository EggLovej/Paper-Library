import {
  getSafeApiError,
  invalidJsonResponse,
  missingSupabaseResponse,
} from "@/lib/api/responses";
import { logAdminAuditEvent } from "@/lib/auth/audit";
import {
  isPaperRating,
  PAPER_RATING_LABELS,
  type PaperRating,
} from "@/lib/paper-ratings";
import {
  type RatingActionVerification,
  verifyRatingActionToken,
} from "@/lib/rating-action-tokens";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

type RatingRequestBody = {
  rating?: unknown;
  token?: unknown;
};

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function pageHtml({
  title,
  message,
  form,
}: {
  title: string;
  message: string;
  form?: {
    paperId: string;
    rating: PaperRating;
    token: string;
    expiresAt: string;
  };
}) {
  const formHtml = form
    ? `<form method="post" action="/api/papers/${encodeURIComponent(form.paperId)}/rate" style="margin-top:24px;">
        <input type="hidden" name="rating" value="${escapeHtml(form.rating)}" />
        <input type="hidden" name="token" value="${escapeHtml(form.token)}" />
        <button type="submit" style="width:100%;min-height:48px;border:0;border-radius:8px;background:#0f766e;color:#fff;font:700 16px/1.2 Arial,sans-serif;cursor:pointer;">Confirm ${escapeHtml(PAPER_RATING_LABELS[form.rating])}</button>
        <p style="margin:12px 0 0;color:#71717a;font-size:12px;line-height:1.5;text-align:center;">This one-time link expires ${escapeHtml(new Date(form.expiresAt).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" }))}.</p>
      </form>`
    : "";

  return `<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${escapeHtml(title)} · ArXiv Sieve</title>
      </head>
      <body style="margin:0;min-height:100vh;background:#f4f4f5;color:#18181b;font-family:Arial,sans-serif;">
        <main style="box-sizing:border-box;width:calc(100% - 32px);max-width:520px;margin:12vh auto;padding:28px;border:1px solid #e4e4e7;border-radius:12px;background:#fff;box-shadow:0 18px 45px rgba(24,24,27,.08);">
          <p style="margin:0 0 8px;color:#0f766e;font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;">ArXiv Sieve</p>
          <h1 style="margin:0 0 12px;font-size:clamp(24px,7vw,30px);line-height:1.2;">${escapeHtml(title)}</h1>
          <p style="margin:0;color:#52525b;font-size:15px;line-height:1.6;">${escapeHtml(message)}</p>
          ${formHtml}
        </main>
      </body>
    </html>`;
}

function htmlResponse(
  input: Parameters<typeof pageHtml>[0],
  status = 200,
) {
  return new Response(pageHtml(input), {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    },
  });
}

function verificationErrorResponse(
  verification: RatingActionVerification,
  asHtml: boolean,
) {
  const expired = !verification.valid && verification.reason === "expired";
  const notConfigured =
    !verification.valid && verification.reason === "not_configured";
  const status = expired ? 410 : notConfigured ? 503 : 401;
  const message = expired
    ? "This rating link has expired. Open the paper in ArXiv Sieve to choose a verdict."
    : notConfigured
      ? "Email rating actions are not configured."
      : "This rating link is invalid.";

  return asHtml
    ? htmlResponse(
        {
          title: expired ? "Link expired" : "Link unavailable",
          message,
        },
        status,
      )
    : Response.json({ error: message }, { status });
}

async function parsePostBody(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";

  if (contentType.includes("application/json")) {
    try {
      return {
        body: (await request.json()) as RatingRequestBody,
        asHtml: false,
      };
    } catch {
      return null;
    }
  }

  try {
    const form = await request.formData();
    return {
      body: {
        rating: form.get("rating"),
        token: form.get("token"),
      } satisfies RatingRequestBody,
      asHtml: true,
    };
  } catch {
    return null;
  }
}

export async function GET(
  request: Request,
  context: RouteContext<"/api/papers/[id]/rate">,
) {
  const { id } = await context.params;
  const url = new URL(request.url);
  const rating = url.searchParams.get("rating");
  const token = url.searchParams.get("token");
  const verification = verifyRatingActionToken({
    paperId: id,
    rating,
    token,
  });

  if (!verification.valid || !isPaperRating(rating) || !token) {
    return verificationErrorResponse(verification, true);
  }

  return htmlResponse({
    title: `Confirm ${PAPER_RATING_LABELS[rating]}`,
    message:
      "Opening an email link never changes your library. Confirm below to save this verdict.",
    form: {
      paperId: id,
      rating,
      token,
      expiresAt: verification.expiresAt,
    },
  });
}

export async function POST(
  request: Request,
  context: RouteContext<"/api/papers/[id]/rate">,
) {
  const { id } = await context.params;
  const parsed = await parsePostBody(request);

  if (!parsed) {
    return invalidJsonResponse();
  }

  const { body, asHtml } = parsed;
  const rating = body.rating;
  const token = typeof body.token === "string" ? body.token : null;
  const verification = verifyRatingActionToken({
    paperId: id,
    rating,
    token,
  });

  if (!verification.valid || !isPaperRating(rating)) {
    return verificationErrorResponse(verification, asHtml);
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return asHtml
      ? htmlResponse(
          {
            title: "Service unavailable",
            message: "The rating could not be saved. Please try again later.",
          },
          503,
        )
      : missingSupabaseResponse();
  }

  const { data, error } = await supabase.rpc("consume_paper_rating_action", {
    p_paper_id: id,
    p_rating: rating,
    p_nonce: verification.nonce,
    p_expires_at: verification.expiresAt,
  });

  if (error) {
    const safeError = getSafeApiError(error, {
      context: "consume email rating action",
      fallbackCode: "RATING_UPDATE_FAILED",
      fallbackMessage: "The rating could not be updated.",
    });

    return asHtml
      ? htmlResponse(
          {
            title: "Could not save verdict",
            message: "The rating could not be saved. Please try again later.",
          },
          500,
        )
      : Response.json(safeError.body, { status: safeError.status });
  }

  const result = data?.[0];

  if (!result) {
    const safeError = getSafeApiError(
      new Error("consume_paper_rating_action returned no result."),
      {
        context: "consume email rating action",
        fallbackCode: "RATING_UPDATE_FAILED",
        fallbackMessage: "The rating could not be updated.",
      },
    );

    return asHtml
      ? htmlResponse(
          {
            title: "Could not save verdict",
            message: "The rating could not be saved. Please try again later.",
          },
          500,
        )
      : Response.json(safeError.body, { status: safeError.status });
  }

  if (result.outcome === "replayed") {
    const message = "This one-time rating link has already been used.";
    return asHtml
      ? htmlResponse({ title: "Link already used", message }, 409)
      : Response.json({ error: message }, { status: 409 });
  }

  if (result.outcome === "expired") {
    const expiredVerification = {
      valid: false as const,
      reason: "expired" as const,
    };
    return verificationErrorResponse(expiredVerification, asHtml);
  }

  if (result.outcome === "not_found") {
    const message = "Paper not found.";
    return asHtml
      ? htmlResponse({ title: "Paper not found", message }, 404)
      : Response.json({ error: message }, { status: 404 });
  }

  if (result.outcome !== "updated" || !result.paper_id) {
    const message = "Please provide a valid rating.";
    return asHtml
      ? htmlResponse({ title: "Invalid verdict", message }, 400)
      : Response.json({ error: message }, { status: 400 });
  }

  await logAdminAuditEvent(supabase, request, {
    action: "paper_rating_updated",
    resourceType: "paper",
    resourceId: id,
    metadata: {
      rating: result.rating,
      source: "email_link",
      actionNonce: verification.nonce,
    },
  });

  if (asHtml) {
    return htmlResponse({
      title: "Verdict saved",
      message: `Saved as ${PAPER_RATING_LABELS[rating]}. You can close this tab.`,
    });
  }

  return Response.json({
    paper: { id: result.paper_id, rating: result.rating },
  });
}
