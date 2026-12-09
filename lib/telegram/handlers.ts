import type { TelegramClient } from "./client.ts";
import {
  HELP_TEXT,
  type CardPaper,
  type LibraryCounts,
  escapeHtml,
  parseCallbackData,
  renderCard,
  renderLikelySkips,
  renderPaper,
  renderSkippedAll,
  renderStatus,
} from "./render.ts";
import type { VerdictAction } from "../verdicts.ts";

// What the bot does with an update from Telegram: a message the owner typed or
// a button the owner pressed. Everything the bot needs from the library comes
// in as "store", so this file knows neither the database nor the network.

export type StoredPaper = CardPaper & { processing_status: string };

export type AddedPaper =
  | { status: "invalid_url"; error: string }
  | { status: "accepted" | "already_exists"; paperId?: string; arxivId: string };

export type BotStore = {
  loadPaper(paperId: string): Promise<StoredPaper | null>;
  // Records a decision made in Telegram and returns the paper afterwards.
  decide(paperId: string, action: VerdictAction): Promise<StoredPaper | null>;
  // The waiting paper that matters most; among equals the oldest.
  nextWaiting(now: Date): Promise<StoredPaper | null>;
  // Every waiting paper Claude would skip.
  likelySkips(now: Date): Promise<StoredPaper[]>;
  // Notes which papers a list named, so "Skip all" skips exactly those.
  markListed(paperIds: string[], listedAt: Date): Promise<void>;
  skipListed(listedAt: Date, now: Date): Promise<number>;
  undoSkippedList(skippedAt: Date, now: Date): Promise<number>;
  counts(now: Date): Promise<LibraryCounts>;
  // Notes which message shows a paper's card.
  rememberCard(paperId: string, messageId: number, sentAt: Date): Promise<void>;
  addPaper(url: string): Promise<AddedPaper>;
};

export type BotDeps = {
  telegram: TelegramClient;
  store: BotStore;
  // The owner's chat, or null while none is connected.
  chatId: number | null;
  // Connects a chat that sent a pairing code. False for a wrong or old code.
  pair(code: string, chatId: number): Promise<boolean>;
  baseUrl: string;
  now: Date;
};

export type UpdateOutcome = {
  result: "ignored" | "paired" | "handled";
  // A paper was added, so the worker should start reading.
  startWorker?: boolean;
};

type IncomingMessage = {
  chatId: number;
  chatType: string;
  text: string | null;
};

type IncomingCallback = {
  id: string;
  fromId: number;
  data: string | null;
  // The message the pressed button sits under.
  message: { chatId: number; messageId: number } | null;
};

const IGNORED: UpdateOutcome = { result: "ignored" };
const HANDLED: UpdateOutcome = { result: "handled" };

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}

export function getUpdateId(update: unknown) {
  const id = asRecord(update)?.update_id;

  return Number.isSafeInteger(id) ? (id as number) : null;
}

function readMessage(update: unknown): IncomingMessage | null {
  const message = asRecord(asRecord(update)?.message);
  const chat = asRecord(message?.chat);

  if (!message || typeof chat?.id !== "number") {
    return null;
  }

  return {
    chatId: chat.id,
    chatType: typeof chat.type === "string" ? chat.type : "",
    text: typeof message.text === "string" ? message.text.trim() : null,
  };
}

function readCallback(update: unknown): IncomingCallback | null {
  const callback = asRecord(asRecord(update)?.callback_query);
  const from = asRecord(callback?.from);

  if (!callback || typeof callback.id !== "string" || typeof from?.id !== "number") {
    return null;
  }

  const message = asRecord(callback.message);
  const chat = asRecord(message?.chat);

  return {
    id: callback.id,
    fromId: from.id,
    data: typeof callback.data === "string" ? callback.data : null,
    message:
      typeof chat?.id === "number" && typeof message?.message_id === "number"
        ? { chatId: chat.id, messageId: message.message_id }
        : null,
  };
}

async function sendCard(deps: BotDeps, chatId: number, paper: StoredPaper) {
  const messageId = await deps.telegram.sendMessage(
    chatId,
    renderCard(paper, { baseUrl: deps.baseUrl, now: deps.now }),
  );

  await deps.store.rememberCard(paper.id, messageId, deps.now);
}

async function sendNext(deps: BotDeps, chatId: number) {
  const paper = await deps.store.nextWaiting(deps.now);

  if (!paper) {
    await deps.telegram.sendMessage(chatId, {
      text: "Nothing waits for a decision.",
    });
    return;
  }

  await sendCard(deps, chatId, paper);
}

async function sendLikelySkips(deps: BotDeps, chatId: number) {
  const papers = await deps.store.likelySkips(deps.now);

  if (papers.length === 0) {
    await deps.telegram.sendMessage(chatId, {
      text: "No likely skips are waiting.",
    });
    return;
  }

  const { message, listed } = renderLikelySkips(papers, {
    baseUrl: deps.baseUrl,
    listedAt: deps.now,
  });

  // Marked before the list goes out: "Skip all" finds its papers by this mark.
  await deps.store.markListed(
    listed.map((paper) => paper.id),
    deps.now,
  );
  await deps.telegram.sendMessage(chatId, message);
}

const ARXIV_ID_PATTERN = /^(?:arxiv:)?(\d{4}\.\d{4,5}(?:v\d+)?)$/i;

// The link in a message, or the link that a bare arXiv number stands for.
function findPaperUrl(text: string) {
  const link = text.match(/https?:\/\/\S+/i)?.[0];

  if (link) {
    return link;
  }

  const id = text.match(ARXIV_ID_PATTERN)?.[1];

  return id ? `https://arxiv.org/abs/${id}` : null;
}

async function addPaper(
  deps: BotDeps,
  chatId: number,
  url: string,
): Promise<UpdateOutcome> {
  const added = await deps.store.addPaper(url);

  if (added.status === "invalid_url") {
    await deps.telegram.sendMessage(chatId, {
      text: `I could not add that. ${escapeHtml(added.error)}`,
    });
    return HANDLED;
  }

  const arxivId = escapeHtml(added.arxivId);

  if (added.status === "accepted") {
    // A paper the owner adds by hand is one the owner wants.
    if (added.paperId) {
      await deps.store.decide(added.paperId, "save");
    }

    await deps.telegram.sendMessage(chatId, {
      text: `Added arXiv ${arxivId} and saved it. Its card follows when it has been read.`,
    });
    return { result: "handled", startWorker: true };
  }

  const paper = added.paperId ? await deps.store.loadPaper(added.paperId) : null;

  if (paper?.processing_status === "completed") {
    await sendCard(deps, chatId, paper);
    return HANDLED;
  }

  await deps.telegram.sendMessage(chatId, {
    text: `arXiv ${arxivId} is already in the library and has not been read yet.`,
  });
  // Sending a paper again starts a failed read once more.
  return { result: "handled", startWorker: true };
}

async function handleMessage(
  deps: BotDeps,
  message: IncomingMessage,
): Promise<UpdateOutcome> {
  const { chatId, text } = message;
  const isOwner = deps.chatId !== null && chatId === deps.chatId;
  const pairingCode = text?.match(/^\/start(?:@\w+)?\s+(\S+)$/)?.[1];

  // The one thing a chat other than the owner's can do: present the code the
  // app created for its signed-in owner.
  if (pairingCode && message.chatType === "private") {
    if (await deps.pair(pairingCode, chatId)) {
      await deps.telegram.sendMessage(chatId, {
        text: `<b>Connected.</b> New papers arrive here from now on.\n\n${HELP_TEXT}`,
      });
      return { result: "paired" };
    }

    if (isOwner) {
      await deps.telegram.sendMessage(chatId, {
        text: "That code no longer works. Create a new one in the app.",
      });
      return HANDLED;
    }

    return IGNORED;
  }

  if (!isOwner) {
    return IGNORED;
  }

  if (!text) {
    await deps.telegram.sendMessage(chatId, {
      text: "I only read text. Send /help to see what I can do.",
    });
    return HANDLED;
  }

  const command = text.match(/^\/([a-z]+)(?:@\w+)?(?:\s|$)/i)?.[1].toLowerCase();

  switch (command) {
    case "next":
      await sendNext(deps, chatId);
      return HANDLED;
    case "skips":
      await sendLikelySkips(deps, chatId);
      return HANDLED;
    case "status":
      await deps.telegram.sendMessage(
        chatId,
        renderStatus(await deps.store.counts(deps.now)),
      );
      return HANDLED;
    case "start":
    case "help":
      await deps.telegram.sendMessage(chatId, { text: HELP_TEXT });
      return HANDLED;
  }

  const url = command ? null : findPaperUrl(text);

  if (url) {
    return addPaper(deps, chatId, url);
  }

  await deps.telegram.sendMessage(chatId, {
    text: "I did not understand that. Send /help to see what I can do.",
  });
  return HANDLED;
}

const VERDICT_NOTES: Record<VerdictAction, string> = {
  save: "Saved",
  skip: "Skipped",
  later: "Back in a week",
  clear: "Undone",
};

async function handleCallback(
  deps: BotDeps,
  callback: IncomingCallback,
): Promise<UpdateOutcome> {
  // In a private chat the chat and the person have the same number.
  if (deps.chatId === null || callback.fromId !== deps.chatId) {
    return IGNORED;
  }

  if (callback.message && callback.message.chatId !== deps.chatId) {
    return IGNORED;
  }

  const { telegram, store, baseUrl, now } = deps;
  const chatId = deps.chatId;
  const action = parseCallbackData(callback.data);
  const edit = async (message: Parameters<TelegramClient["editMessage"]>[2]) => {
    if (callback.message) {
      await telegram.editMessage(chatId, callback.message.messageId, message);
    }
  };
  // The answer only stops the button's spinner and shows a short note.
  // Telegram refuses it for a tap that is more than a few seconds old, and
  // that must not keep the card from showing what the tap did.
  const answer = async (text?: string) => {
    try {
      await telegram.answerCallback(callback.id, text);
    } catch (error) {
      console.warn("Telegram did not take the answer to a button press", {
        error: error instanceof Error ? error.message : "Unknown error.",
      });
    }
  };

  if (!action) {
    await answer();
    return IGNORED;
  }

  switch (action.type) {
    case "verdict": {
      const paper = await store.decide(action.paperId, action.action);

      if (!paper) {
        await answer("This paper is no longer in the library.");
        return HANDLED;
      }

      await answer(VERDICT_NOTES[action.action]);
      await edit(renderPaper(paper, { baseUrl, now }));
      return HANDLED;
    }

    case "view": {
      const paper = await store.loadPaper(action.paperId);

      if (!paper) {
        await answer("This paper is no longer in the library.");
        return HANDLED;
      }

      await answer();
      await edit(renderCard(paper, { view: action.view, baseUrl, now }));
      return HANDLED;
    }

    case "next":
      await answer();
      await sendNext(deps, chatId);
      return HANDLED;

    case "skip_all": {
      const count = await store.skipListed(action.listedAt, now);

      if (count === 0) {
        await answer("This list is out of date. Send /skips for a new one.");
        return HANDLED;
      }

      await answer(`Skipped ${count}`);
      await edit(renderSkippedAll(count, now));
      return HANDLED;
    }

    case "undo_skip_all": {
      const count = await store.undoSkippedList(action.skippedAt, now);

      await answer("Undone");
      await edit({
        text:
          count > 0
            ? `Brought back ${count} ${count === 1 ? "paper" : "papers"}. Send /skips to see ${count === 1 ? "it" : "them"} again.`
            : "There was nothing left to bring back.",
      });
      return HANDLED;
    }
  }
}

// Handles one update. Anything that does not come from the owner's chat is
// ignored without an answer, so the bot gives nothing away to strangers.
export async function handleUpdate(
  deps: BotDeps,
  update: unknown,
): Promise<UpdateOutcome> {
  const callback = readCallback(update);

  if (callback) {
    return handleCallback(deps, callback);
  }

  const message = readMessage(update);

  return message ? handleMessage(deps, message) : IGNORED;
}
