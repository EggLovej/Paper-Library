import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import type { SupabaseServerClient } from "../supabase/server.ts";

// Which Telegram chat belongs to the owner. The bot answers that chat and no
// other. The chat is connected with a code that the app creates for its
// signed-in owner and that works once, for a quarter of an hour.

const TELEGRAM_CONNECTION_KEY = "telegram";
const PAIRING_MINUTES = 15;

export type TelegramConnection = {
  chatId: number | null;
  pairedAt: string | null;
  botUsername: string | null;
  // The address the owner used when connecting. Cards link back to it.
  appUrl: string | null;
  // Only a fingerprint of the code is kept.
  pairingCodeHash: string | null;
  pairingExpiresAt: string | null;
};

const NOT_CONNECTED: TelegramConnection = {
  chatId: null,
  pairedAt: null,
  botUsername: null,
  appUrl: null,
  pairingCodeHash: null,
  pairingExpiresAt: null,
};

function textOrNull(value: unknown) {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function toConnection(value: unknown): TelegramConnection {
  if (!value || typeof value !== "object") {
    return NOT_CONNECTED;
  }

  const stored = value as Record<string, unknown>;

  return {
    chatId: Number.isSafeInteger(stored.chatId) ? (stored.chatId as number) : null,
    pairedAt: textOrNull(stored.pairedAt),
    botUsername: textOrNull(stored.botUsername),
    appUrl: textOrNull(stored.appUrl),
    pairingCodeHash: textOrNull(stored.pairingCodeHash),
    pairingExpiresAt: textOrNull(stored.pairingExpiresAt),
  };
}

export async function loadTelegramConnection(
  supabase: SupabaseServerClient,
): Promise<TelegramConnection> {
  const { data, error } = await supabase
    .from("app_settings")
    .select("value")
    .eq("key", TELEGRAM_CONNECTION_KEY)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return toConnection(data?.value);
}

async function saveTelegramConnection(
  supabase: SupabaseServerClient,
  connection: TelegramConnection,
  now: Date,
) {
  const { error } = await supabase.from("app_settings").upsert({
    key: TELEGRAM_CONNECTION_KEY,
    value: connection,
    updated_at: now.toISOString(),
  });

  if (error) {
    throw new Error(error.message);
  }
}

function fingerprint(code: string) {
  return createHash("sha256").update(code).digest("hex");
}

export function isPairingPending(connection: TelegramConnection, now: Date) {
  return (
    connection.pairingCodeHash !== null &&
    connection.pairingExpiresAt !== null &&
    new Date(connection.pairingExpiresAt).getTime() > now.getTime()
  );
}

// Creates the code the owner sends to the bot. A code created earlier stops
// working.
export async function startPairing(
  supabase: SupabaseServerClient,
  details: { botUsername: string; appUrl: string },
  now = new Date(),
) {
  const connection = await loadTelegramConnection(supabase);
  const code = randomBytes(16).toString("hex");
  const expiresAt = new Date(
    now.getTime() + PAIRING_MINUTES * 60_000,
  ).toISOString();

  await saveTelegramConnection(
    supabase,
    {
      ...connection,
      botUsername: details.botUsername,
      appUrl: details.appUrl,
      pairingCodeHash: fingerprint(code),
      pairingExpiresAt: expiresAt,
    },
    now,
  );

  return {
    code,
    expiresAt,
    link: `https://t.me/${details.botUsername}?start=${code}`,
  };
}

// Connects the chat that sent the code, if the code is the current one.
export async function completePairing(
  supabase: SupabaseServerClient,
  code: string,
  chatId: number,
  now = new Date(),
) {
  const connection = await loadTelegramConnection(supabase);

  if (!isPairingPending(connection, now) || !connection.pairingCodeHash) {
    return false;
  }

  const expected = Buffer.from(connection.pairingCodeHash, "hex");
  const given = Buffer.from(fingerprint(code), "hex");

  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return false;
  }

  await saveTelegramConnection(
    supabase,
    {
      ...connection,
      chatId,
      pairedAt: now.toISOString(),
      pairingCodeHash: null,
      pairingExpiresAt: null,
    },
    now,
  );

  return true;
}

export async function disconnectTelegram(
  supabase: SupabaseServerClient,
  now = new Date(),
) {
  const connection = await loadTelegramConnection(supabase);

  await saveTelegramConnection(
    supabase,
    {
      ...connection,
      chatId: null,
      pairedAt: null,
      pairingCodeHash: null,
      pairingExpiresAt: null,
    },
    now,
  );
}
