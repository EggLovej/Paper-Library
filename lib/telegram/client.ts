import { createHmac } from "node:crypto";

import {
  ExternalRequestError,
  decodeExternalText,
  fetchExternalResource,
  invalidExternalResponseError,
} from "../external-request.ts";

// The few calls of the Telegram Bot API the app needs. The bot token is part
// of every request URL, so no URL is ever logged or put into an error.

const TELEGRAM_TIMEOUT_MS = 10_000;
const TELEGRAM_MAX_BYTES = 1024 * 1024;

export type InlineButton =
  | { text: string; callback_data: string }
  | { text: string; url: string };

export type InlineKeyboard = { inline_keyboard: InlineButton[][] };

// A message as the bot sends or rewrites it.
export type OutgoingMessage = {
  text: string;
  reply_markup?: InlineKeyboard;
};

type SendOptions = { silent?: boolean };

export type TelegramClient = {
  getMe(): Promise<{ id: number; username: string }>;
  setWebhook(url: string, secretToken: string): Promise<void>;
  setCommands(
    commands: readonly { command: string; description: string }[],
  ): Promise<void>;
  // Returns the id of the new message.
  sendMessage(
    chatId: number,
    message: OutgoingMessage,
    options?: SendOptions,
  ): Promise<number>;
  editMessage(
    chatId: number,
    messageId: number,
    message: OutgoingMessage,
  ): Promise<void>;
  answerCallback(callbackQueryId: string, text?: string): Promise<void>;
};

export function getTelegramToken() {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();

  return token ? token : null;
}

export function isTelegramConfigured() {
  return getTelegramToken() !== null;
}

// Telegram sends this value back in a header with every update, which is how
// the webhook knows a request comes from Telegram. It follows from the bot
// token, so there is no second secret to store.
export function getWebhookSecret(token: string) {
  return createHmac("sha256", token).update("paperadar-webhook").digest("hex");
}

type TelegramAnswer = {
  ok?: unknown;
  result?: unknown;
  description?: unknown;
  error_code?: unknown;
};

type ClientOptions = { fetchImpl?: typeof fetch };

export function createTelegramClient(
  token: string,
  options: ClientOptions = {},
): TelegramClient {
  async function call(method: string, params: Record<string, unknown>) {
    const resource = await fetchExternalResource(
      `https://api.telegram.org/bot${token}/${method}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      },
      {
        service: "telegram",
        timeoutMs: TELEGRAM_TIMEOUT_MS,
        maxBytes: TELEGRAM_MAX_BYTES,
        // Telegram explains a refusal in the body.
        allowHttpError: true,
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      },
    );
    let answer: TelegramAnswer;

    try {
      answer = JSON.parse(decodeExternalText(resource)) as TelegramAnswer;
    } catch {
      throw invalidExternalResponseError("telegram");
    }

    if (answer.ok !== true) {
      const status = resource.response.status;
      const description =
        typeof answer.description === "string"
          ? answer.description.slice(0, 200)
          : "no reason given";
      const retryable = status === 429 || status >= 500;

      throw new ExternalRequestError({
        service: "telegram",
        code: retryable ? "UPSTREAM_SERVER_ERROR" : "UPSTREAM_CLIENT_ERROR",
        message: `Telegram refused ${method} (HTTP ${status}): ${description}`,
        retryable,
        status,
      });
    }

    return answer.result;
  }

  function messageParams(message: OutgoingMessage) {
    return {
      text: message.text,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      ...(message.reply_markup ? { reply_markup: message.reply_markup } : {}),
    };
  }

  return {
    async getMe() {
      const result = (await call("getMe", {})) as {
        id?: unknown;
        username?: unknown;
      } | null;

      if (typeof result?.id !== "number" || typeof result.username !== "string") {
        throw invalidExternalResponseError("telegram");
      }

      return { id: result.id, username: result.username };
    },

    async setWebhook(url, secretToken) {
      await call("setWebhook", {
        url,
        secret_token: secretToken,
        allowed_updates: ["message", "callback_query"],
      });
    },

    async setCommands(commands) {
      await call("setMyCommands", { commands });
    },

    async sendMessage(chatId, message, sendOptions = {}) {
      const result = (await call("sendMessage", {
        chat_id: chatId,
        ...messageParams(message),
        ...(sendOptions.silent ? { disable_notification: true } : {}),
      })) as { message_id?: unknown } | null;

      if (typeof result?.message_id !== "number") {
        throw invalidExternalResponseError("telegram");
      }

      return result.message_id;
    },

    async editMessage(chatId, messageId, message) {
      try {
        await call("editMessageText", {
          chat_id: chatId,
          message_id: messageId,
          ...messageParams(message),
        });
      } catch (error) {
        // Rewriting a message with what it already says is not a failure.
        if (
          error instanceof ExternalRequestError &&
          error.message.includes("message is not modified")
        ) {
          return;
        }

        throw error;
      }
    },

    async answerCallback(callbackQueryId, text) {
      await call("answerCallbackQuery", {
        callback_query_id: callbackQueryId,
        ...(text ? { text } : {}),
      });
    },
  };
}
