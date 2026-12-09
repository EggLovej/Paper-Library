import { timingSafeEqual } from "node:crypto";

import { after } from "next/server";

import { getAppBaseUrl } from "@/lib/app-url";
import { logSystemAuditEvent } from "@/lib/auth/audit";
import { getErrorMessage } from "@/lib/errors";
import { runPaperWorker } from "@/lib/jobs/paper-processing-jobs";
import { submitPaperUrl } from "@/lib/papers/submit-paper";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  createTelegramClient,
  getTelegramToken,
  getWebhookSecret,
} from "@/lib/telegram/client";
import {
  completePairing,
  loadTelegramConnection,
} from "@/lib/telegram/connection";
import { getUpdateId, handleUpdate } from "@/lib/telegram/handlers";
import { createBotStore } from "@/lib/telegram/store";

export const runtime = "nodejs";
// A tap is answered within a second. The time is for reading a paper that was
// added by sending its link.
export const maxDuration = 300;

const UNIQUE_VIOLATION = "23505";

// Telegram repeats the secret it was given when the webhook was registered.
function comesFromTelegram(request: Request, token: string) {
  const given = Buffer.from(
    request.headers.get("x-telegram-bot-api-secret-token") ?? "",
  );
  const expected = Buffer.from(getWebhookSecret(token));

  return given.length === expected.length && timingSafeEqual(given, expected);
}

// Telegram posts every message and button press here. Whatever happens to an
// accepted update, the answer is 200: any other answer makes Telegram deliver
// it again.
export async function POST(request: Request) {
  const startedAtMs = Date.now();
  const token = getTelegramToken();

  if (!token || !comesFromTelegram(request, token)) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  const supabase = createSupabaseServerClient();
  let update: unknown;

  try {
    update = await request.json();
  } catch {
    return Response.json({ ok: true });
  }

  const updateId = getUpdateId(update);

  if (!supabase || updateId === null) {
    return Response.json({ ok: true });
  }

  // An update is handled once, however often it is delivered.
  const { error: recordError } = await supabase
    .from("telegram_updates")
    .insert({ update_id: updateId });

  if (recordError) {
    if (recordError.code !== UNIQUE_VIOLATION) {
      console.error("A Telegram update could not be recorded", {
        updateId,
        error: recordError.message,
      });
    }

    return Response.json({ ok: true });
  }

  try {
    const connection = await loadTelegramConnection(supabase);
    const outcome = await handleUpdate(
      {
        telegram: createTelegramClient(token),
        store: createBotStore(supabase, {
          addPaper: (url) =>
            submitPaperUrl(supabase, url, { auditSource: "telegram" }),
        }),
        chatId: connection.chatId,
        pair: (code, chatId) => completePairing(supabase, code, chatId),
        baseUrl: connection.appUrl ?? getAppBaseUrl(),
        now: new Date(),
      },
      update,
    );

    if (outcome.result === "paired") {
      await logSystemAuditEvent(supabase, { action: "telegram_chat_connected" });
    }

    if (outcome.startWorker) {
      after(() =>
        runPaperWorker(supabase, {
          source: "telegram",
          startedAtMs,
          maxDurationSeconds: maxDuration,
        }),
      );
    }
  } catch (error) {
    console.error("A Telegram update could not be handled", {
      updateId,
      error: getErrorMessage(error, "Unknown error."),
    });
  }

  return Response.json({ ok: true });
}
