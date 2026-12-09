import { missingSupabaseResponse } from "@/lib/api/responses";
import { isAdminRequest, isTrustedOriginRequest } from "@/lib/auth/admin";
import { getErrorMessage } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  forgetOldTelegramUpdates,
  sendDailyLikelySkips,
} from "@/lib/telegram/notify";

export const runtime = "nodejs";
export const maxDuration = 60;

function isAuthorized(request: Request) {
  const cronSecret = process.env.CRON_SECRET;

  if (!cronSecret && process.env.NODE_ENV !== "production") {
    return true;
  }

  if (
    cronSecret &&
    request.headers.get("authorization") === `Bearer ${cronSecret}`
  ) {
    return true;
  }

  return isTrustedOriginRequest(request) && isAdminRequest(request);
}

// Once a day, called by Vercel: sends the list of papers Claude would skip,
// if new ones arrived, and tidies up.
export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  try {
    const likelySkips = await sendDailyLikelySkips(supabase);

    await forgetOldTelegramUpdates(supabase);

    return Response.json({ likelySkips });
  } catch (error) {
    const details = getErrorMessage(error, "Unknown error.");

    console.error("The daily Telegram run failed", { error: details });

    return Response.json(
      { error: "The daily run failed.", details },
      { status: 500 },
    );
  }
}
