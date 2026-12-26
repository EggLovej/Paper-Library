import { after } from "next/server";

import { getErrorMessage } from "@/lib/errors";
import { isPaperRating } from "@/lib/paper-ratings";
import { refreshTelegramCard } from "@/lib/telegram/notify";
import { setVerdictFromRating } from "@/lib/verdicts";
import { invalidJsonResponse, missingSupabaseResponse } from "@/lib/api/responses";
import { logAdminAuditEvent } from "@/lib/auth/audit";
import { requireAdminRequest } from "@/lib/auth/admin";
import { loadPaperSync } from "@/lib/scholar-inbox/store";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

type RatingRequestBody = {
  rating?: unknown;
};

export async function PATCH(
  request: Request,
  context: RouteContext<"/api/papers/[id]">,
) {
  const unauthorized = requireAdminRequest(request);

  if (unauthorized) {
    return unauthorized;
  }

  const { id } = await context.params;
  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  let body: RatingRequestBody;

  try {
    body = (await request.json()) as RatingRequestBody;
  } catch {
    return invalidJsonResponse();
  }

  if (
    body.rating !== null &&
    body.rating !== undefined &&
    !isPaperRating(body.rating)
  ) {
    return Response.json(
      { error: "Please provide a valid rating." },
      { status: 400 },
    );
  }

  let data: Awaited<ReturnType<typeof setVerdictFromRating>>;

  try {
    data = await setVerdictFromRating(supabase, id, body.rating ?? null, "web");
  } catch (error) {
    return Response.json(
      {
        error: "The paper could not be updated.",
        details: getErrorMessage(error, "Unknown error."),
      },
      { status: 500 },
    );
  }

  if (!data) {
    return Response.json({ error: "Paper not found." }, { status: 404 });
  }

  // The card in Telegram shows the same decision. It is brought up to date
  // after the answer, so Telegram never slows the app down.
  after(() => refreshTelegramCard(supabase, id));

  await logAdminAuditEvent(supabase, request, {
    action: "paper_rating_updated",
    resourceType: "paper",
    resourceId: id,
    metadata: { rating: data.rating ?? null, source: "app" },
  });

  // The verdict is saved whatever happens here: how it stands at Scholar
  // Inbox is only shown next to it.
  const scholarInbox = await loadPaperSync(supabase, id).catch(() => null);

  return Response.json({ paper: { ...data, scholar_inbox: scholarInbox } });
}

export async function DELETE(
  request: Request,
  context: RouteContext<"/api/papers/[id]">,
) {
  const unauthorized = requireAdminRequest(request);

  if (unauthorized) {
    return unauthorized;
  }

  const { id } = await context.params;
  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  // Tossing deletes the paper and notes a thumbs-down for Scholar Inbox in
  // the same step, so the rating is owed even though the paper is gone.
  const { data: tossed, error } = await supabase.rpc("toss_paper", {
    p_paper_id: id,
  });

  if (error) {
    return Response.json(
      { error: "The paper could not be deleted.", details: error.message },
      { status: 500 },
    );
  }

  if (!tossed) {
    return Response.json({ error: "Paper not found." }, { status: 404 });
  }

  await logAdminAuditEvent(supabase, request, {
    action: "paper_deleted",
    resourceType: "paper",
    resourceId: id,
  });

  return Response.json({ status: "deleted", paperId: id });
}
