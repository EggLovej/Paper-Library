import { missingSupabaseResponse } from "@/lib/api/responses";
import { logAdminAuditEvent } from "@/lib/auth/audit";
import { isAdminRequest, requireAdminRequest } from "@/lib/auth/admin";
import { getAppBaseUrl } from "@/lib/app-url";
import { getErrorMessage } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  createTelegramClient,
  getTelegramToken,
  getWebhookSecret,
} from "@/lib/telegram/client";
import {
  disconnectTelegram,
  isPairingPending,
  loadTelegramConnection,
  startPairing,
} from "@/lib/telegram/connection";
import { BOT_COMMANDS } from "@/lib/telegram/render";

export const runtime = "nodejs";

// The address Telegram and the links in cards use: the one the owner is on
// right now when it is a public one, otherwise the configured one.
function getPublicAppUrl(request: Request) {
  const origin = new URL(request.url).origin;

  return origin.startsWith("https://") ? origin : getAppBaseUrl();
}

// Whether Telegram is set up and a chat is connected.
export async function GET(request: Request) {
  if (!isAdminRequest(request)) {
    return Response.json({ error: "Admin login required." }, { status: 401 });
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  const connection = await loadTelegramConnection(supabase);

  return Response.json({
    configured: getTelegramToken() !== null,
    connected: connection.chatId !== null,
    pairedAt: connection.pairedAt,
    botUsername: connection.botUsername,
    pairingPending: isPairingPending(connection, new Date()),
  });
}

// Points the bot at this app and creates the code that connects a chat.
export async function POST(request: Request) {
  const unauthorized = requireAdminRequest(request);

  if (unauthorized) {
    return unauthorized;
  }

  const token = getTelegramToken();

  if (!token) {
    return Response.json(
      { error: "TELEGRAM_BOT_TOKEN is not set for this deployment." },
      { status: 409 },
    );
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  const appUrl = getPublicAppUrl(request);

  if (!appUrl.startsWith("https://")) {
    return Response.json(
      {
        error:
          "Telegram can only reach the app at its public address. Connect from there.",
      },
      { status: 409 },
    );
  }

  try {
    const telegram = createTelegramClient(token);
    const bot = await telegram.getMe();

    await telegram.setWebhook(
      `${appUrl}/api/telegram/webhook`,
      getWebhookSecret(token),
    );
    await telegram.setCommands(BOT_COMMANDS);

    const pairing = await startPairing(supabase, {
      botUsername: bot.username,
      appUrl,
    });

    await logAdminAuditEvent(supabase, request, {
      action: "telegram_pairing_started",
      metadata: { botUsername: bot.username },
    });

    return Response.json({
      botUsername: bot.username,
      link: pairing.link,
      code: pairing.code,
      expiresAt: pairing.expiresAt,
    });
  } catch (error) {
    return Response.json(
      {
        error: "Telegram could not be set up.",
        details: getErrorMessage(error, "Unknown error."),
      },
      { status: 502 },
    );
  }
}

// Disconnects the chat. The bot stops sending and answering until a chat is
// connected again.
export async function DELETE(request: Request) {
  const unauthorized = requireAdminRequest(request);

  if (unauthorized) {
    return unauthorized;
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  await disconnectTelegram(supabase);
  await logAdminAuditEvent(supabase, request, {
    action: "telegram_chat_disconnected",
  });

  return Response.json({ connected: false });
}
