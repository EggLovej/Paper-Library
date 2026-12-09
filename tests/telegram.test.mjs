import assert from "node:assert/strict";
import test from "node:test";

import {
  createTelegramClient,
  getWebhookSecret,
} from "../lib/telegram/client.ts";
import {
  completePairing,
  disconnectTelegram,
  loadTelegramConnection,
  startPairing,
} from "../lib/telegram/connection.ts";
import { handleUpdate } from "../lib/telegram/handlers.ts";
import { isQuietHour } from "../lib/telegram/quiet-hours.ts";
import {
  buildCallbackData,
  parseCallbackData,
  renderCard,
  renderLikelySkips,
  renderPaper,
} from "../lib/telegram/render.ts";
import {
  describeRatingChange,
  describeVerdictChange,
  isWaiting,
} from "../lib/verdicts.ts";

const NOW = new Date("2026-12-09T10:00:00.000Z");
const BASE_URL = "https://papers.example";
const OWNER_CHAT = 4242;
const PAPER_ID = "11111111-2222-4333-8444-555555555555";

function createPaper(overrides = {}) {
  return {
    id: PAPER_ID,
    arxiv_id: "2612.01234",
    title: "Sparse Probes <Revisited> & Tested",
    authors: ["Ada Lovelace", "Alan Turing", "Grace Hopper", "Kurt Gödel"],
    brief: {
      tldr: "Sparse probes recover 80% of the features.",
      tldr_plain: "A simple tool finds most of what the model knows.",
      novelty: "First test on models above 10B parameters.",
      novelty_plain: "Nobody had tried this on large models.",
      method: "They train probes on three models.",
      reading_guide: "Read section 4 and Table 2.",
      claims: [
        {
          claim: "Probes scale to large models.",
          evidence: "80.2% recovery on the 12B model",
          where: "Table 2, p. 6",
        },
        { claim: "Costs stay flat.", evidence: "3 GPU hours", where: "p. 8" },
      ],
      caveats: ["Only one model family was tested.", "No held-out features."],
    },
    relevance: {
      reason: "Matches your interest in interpretability at scale.",
      reason_plain: "It is about looking inside large models, which you follow.",
    },
    relevance_label: "read",
    relevance_score: 4,
    verdict: null,
    snoozed_until: null,
    processing_status: "completed",
    ...overrides,
  };
}

function buttonTexts(message) {
  return message.reply_markup.inline_keyboard.flat().map((button) => button.text);
}

// ---------------------------------------------------------------- verdicts

test("Save and Skip set the verdict and the matching old rating", () => {
  const saved = describeVerdictChange("save", "telegram", NOW);
  const skipped = describeVerdictChange("skip", "web", NOW);

  assert.equal(saved.verdict, "save");
  assert.equal(saved.rating, "interested");
  assert.equal(saved.verdict_source, "telegram");
  assert.equal(saved.verdict_at, NOW.toISOString());
  assert.equal(saved.snoozed_until, null);
  assert.equal(skipped.verdict, "skip");
  assert.equal(skipped.rating, "not_interested");
});

test("Later leaves the paper undecided and hides it for seven days", () => {
  const later = describeVerdictChange("later", "telegram", NOW);

  assert.equal(later.verdict, null);
  assert.equal(later.rating, null);
  assert.equal(later.snoozed_until, "2026-12-16T10:00:00.000Z");
});

test("Undo takes a decision back completely", () => {
  assert.deepEqual(describeVerdictChange("clear", "telegram", NOW), {
    verdict: null,
    verdict_at: null,
    verdict_source: null,
    snoozed_until: null,
    rating: null,
    updated_at: NOW.toISOString(),
  });
});

test("the four old ratings map onto save, skip and waiting", () => {
  const verdictOf = (rating) =>
    describeRatingChange(rating, "web", NOW).verdict;

  assert.equal(verdictOf("interested"), "save");
  assert.equal(verdictOf("read_later"), "save");
  assert.equal(verdictOf("not_interested"), "skip");
  assert.equal(verdictOf("maybe"), null);
  assert.equal(verdictOf(null), null);
  // The old rating itself is kept as it was given.
  assert.equal(describeRatingChange("read_later", "web", NOW).rating, "read_later");
  assert.equal(describeRatingChange("maybe", "web", NOW).rating, "maybe");
});

test("a paper waits when it is read, undecided and not put off", () => {
  const paper = { processing_status: "completed", verdict: null, snoozed_until: null };

  assert.equal(isWaiting(paper, NOW), true);
  assert.equal(isWaiting({ ...paper, verdict: "save" }, NOW), false);
  assert.equal(isWaiting({ ...paper, processing_status: "pending" }, NOW), false);
  assert.equal(
    isWaiting({ ...paper, snoozed_until: "2026-12-10T00:00:00.000Z" }, NOW),
    false,
  );
  assert.equal(
    isWaiting({ ...paper, snoozed_until: "2026-12-01T00:00:00.000Z" }, NOW),
    true,
  );
});

// ------------------------------------------------------------- button data

test("every button's data survives the round trip and fits Telegram's limit", () => {
  const actions = [
    { type: "verdict", action: "save", paperId: PAPER_ID },
    { type: "verdict", action: "skip", paperId: PAPER_ID },
    { type: "verdict", action: "later", paperId: PAPER_ID },
    { type: "verdict", action: "clear", paperId: PAPER_ID },
    { type: "view", view: "card", paperId: PAPER_ID },
    { type: "view", view: "plain", paperId: PAPER_ID },
    { type: "view", view: "details", paperId: PAPER_ID },
    { type: "next" },
    { type: "skip_all", listedAt: NOW },
    { type: "undo_skip_all", skippedAt: NOW },
  ];

  for (const action of actions) {
    const data = buildCallbackData(action);

    assert.ok(Buffer.byteLength(data) <= 64, data);
    assert.deepEqual(parseCallbackData(data), action);
  }
});

test("button data the bot did not write is rejected", () => {
  for (const data of ["", "s", "s:not-a-uuid", "zz:" + PAPER_ID, "sa:soon", 7, null]) {
    assert.equal(parseCallbackData(data), null);
  }
});

// ------------------------------------------------------------------- cards

// A message's length as Telegram counts it: without tags, an escaped
// character counted once.
function visibleLength(html) {
  return html.replace(/<[^>]+>/g, "").replace(/&(?:amp|lt|gt|quot);/g, "&").length;
}

test("a card says why, what, the evidence and one doubt, and offers the decisions", () => {
  const card = renderCard(createPaper(), { baseUrl: BASE_URL, now: NOW });

  assert.match(card.text, /Read · 4\/5/);
  assert.match(card.text, /Sparse Probes &lt;Revisited&gt; &amp; Tested/);
  assert.match(card.text, /Ada Lovelace, Alan Turing, Grace Hopper et al\./);
  assert.match(card.text, /Matches your interest in interpretability at scale\./);
  assert.match(card.text, /Sparse probes recover 80% of the features\./);
  assert.match(card.text, /80\.2% recovery on the 12B model \(Table 2, p\. 6\)/);
  assert.match(card.text, /Only one model family was tested\./);
  assert.doesNotMatch(card.text, /No held-out features/);
  assert.deepEqual(buttonTexts(card), [
    "Save", "Skip", "Later", "Details", "Plain English", "PDF", "Open",
  ]);

  const links = card.reply_markup.inline_keyboard[2].map((button) => button.url);

  assert.deepEqual(links, [
    "https://arxiv.org/pdf/2612.01234",
    "https://papers.example/?paper=2612.01234",
  ]);
});

test("the plain English card uses the plain wording", () => {
  const card = renderCard(createPaper(), { view: "plain", baseUrl: BASE_URL, now: NOW });

  assert.match(card.text, /A simple tool finds most of what the model knows\./);
  assert.match(card.text, /looking inside large models/);
  assert.match(card.text, /Nobody had tried this on large models\./);
  assert.ok(buttonTexts(card).includes("Technical"));
});

test("the closer look lists every claim and every doubt", () => {
  const card = renderCard(createPaper(), { view: "details", baseUrl: BASE_URL, now: NOW });

  assert.match(card.text, /1\. Probes scale to large models\./);
  assert.match(card.text, /2\. Costs stay flat\./);
  assert.match(card.text, /No held-out features\./);
  assert.match(card.text, /Read section 4 and Table 2\./);
  assert.ok(buttonTexts(card).includes("Back"));
});

test("a card stays within what Telegram accepts, however long the brief", () => {
  const long = "word ".repeat(3_000);
  const paper = createPaper({
    title: long,
    brief: {
      tldr: long,
      method: long,
      reading_guide: long,
      claims: Array.from({ length: 4 }, () => ({ claim: long, evidence: long, where: long })),
      caveats: [long, long, long, long],
    },
    relevance: { reason: long },
  });

  for (const view of ["card", "plain", "details"]) {
    const card = renderCard(paper, { view, baseUrl: BASE_URL, now: NOW });

    assert.ok(visibleLength(card.text) <= 4096, `${view}: ${visibleLength(card.text)}`);
    assert.ok(card.text.length > 0);
  }
});

test("a section that is too long is left out without taking the later ones with it", () => {
  // Every character here is escaped to several, which must not count.
  const claim = { claim: "a < b & c > d ".repeat(20), evidence: "x < y ".repeat(60), where: "Table 2" };
  const paper = createPaper({
    brief: {
      tldr: "Short.",
      method: "The method in one line.",
      reading_guide: "Read section 4.",
      claims: [claim, claim, claim, claim],
      caveats: ["word ".repeat(64), "word ".repeat(64), "word ".repeat(64), "word ".repeat(64)],
    },
  });
  const card = renderCard(paper, { view: "details", baseUrl: BASE_URL, now: NOW });

  assert.ok(visibleLength(card.text) <= 4096);
  assert.match(card.text, /Claims and evidence/);
  assert.doesNotMatch(card.text, /Reasons for doubt/);
  assert.match(card.text, /The method in one line\./);
  assert.match(card.text, /Read section 4\./);
});

test("text is never cut through the middle of a symbol", () => {
  const symbols = "𝒪".repeat(400);
  const paper = createPaper({
    title: symbols,
    brief: { tldr: symbols, claims: [{ claim: symbols, evidence: symbols }], caveats: [symbols] },
    relevance: { reason: symbols },
  });

  for (const view of ["card", "details"]) {
    assert.ok(renderCard(paper, { view, baseUrl: BASE_URL, now: NOW }).text.isWellFormed(), view);
  }

  const { message } = renderLikelySkips([paper], { baseUrl: BASE_URL, listedAt: NOW });

  assert.ok(message.text.isWellFormed());
});

test("a decided paper collapses to one line with Undo and Next", () => {
  const saved = renderPaper(createPaper({ verdict: "save" }), { baseUrl: BASE_URL, now: NOW });
  const later = renderPaper(
    createPaper({ snoozed_until: "2026-12-16T10:00:00.000Z" }),
    { baseUrl: BASE_URL, now: NOW },
  );
  const waiting = renderPaper(createPaper(), { baseUrl: BASE_URL, now: NOW });

  assert.match(saved.text, /^<b>Saved<\/b> · Sparse Probes/);
  assert.equal(saved.text.includes("\n"), false);
  assert.deepEqual(buttonTexts(saved), ["Undo", "Next"]);
  assert.match(later.text, /^<b>Later, back on 16 Dec<\/b>/);
  assert.ok(buttonTexts(waiting).includes("Save"));
});

function createSkips(count, overrides = {}) {
  return Array.from({ length: count }, (_, index) =>
    createPaper({
      id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      arxiv_id: `2612.1${String(index).padStart(4, "0")}`,
      title: `Paper ${index + 1}`,
      relevance: { reason: "Outside your topics." },
      relevance_label: "skip",
      relevance_score: 1,
      ...overrides,
    }),
  );
}

test("the likely skips come as one list with one button for all", () => {
  const papers = createSkips(3);
  const { message, listed } = renderLikelySkips(papers, { baseUrl: BASE_URL, listedAt: NOW });

  assert.match(message.text, /<b>3 likely skips<\/b>/);
  assert.match(message.text, /1\. <a href="https:\/\/papers\.example\/\?paper=2612\.10000">Paper 1<\/a>/);
  assert.match(message.text, /3\. <a [^>]+>Paper 3<\/a>\n    Outside your topics\./);
  assert.deepEqual(listed, papers);
  assert.deepEqual(buttonTexts(message), ["Skip all 3"]);
  assert.deepEqual(
    parseCallbackData(message.reply_markup.inline_keyboard[0][0].callback_data),
    { type: "skip_all", listedAt: NOW },
  );

  const single = renderLikelySkips(papers.slice(0, 1), { baseUrl: BASE_URL, listedAt: NOW });

  assert.match(single.message.text, /<b>1 likely skip<\/b>/);
  assert.deepEqual(buttonTexts(single.message), ["Skip it"]);
});

test("a long list names twelve papers, says so, and offers to skip only those", () => {
  const papers = createSkips(17);
  const { message, listed } = renderLikelySkips(papers, { baseUrl: BASE_URL, listedAt: NOW });

  assert.match(message.text, /<b>12 of 17 likely skips<\/b>/);
  assert.match(message.text, /send \/skips for the next ones/);
  assert.match(message.text, /12\. <a [^>]+>Paper 12<\/a>/);
  assert.doesNotMatch(message.text, /Paper 13</);
  assert.deepEqual(listed, papers.slice(0, 12));
  assert.deepEqual(buttonTexts(message), ["Skip these 12"]);
});

test("every paper a list will skip is named in it, however long the titles", () => {
  const papers = createSkips(12, {
    title: "A very long title about a narrow topic, repeated. ".repeat(6),
    relevance: { reason: "A long reason why this is outside your topics. ".repeat(8) },
  });
  const { message, listed } = renderLikelySkips(papers, { baseUrl: BASE_URL, listedAt: NOW });
  const named = message.text.match(/^\d+\. <a /gm) ?? [];

  assert.ok(visibleLength(message.text) <= 4096, String(visibleLength(message.text)));
  assert.ok(listed.length > 0);
  assert.equal(named.length, listed.length);
  assert.match(
    buttonTexts(message)[0],
    new RegExp(`^Skip (all|these) ${listed.length}$`),
  );
});

// -------------------------------------------------------------- quiet hours

test("cards are silent between ten at night and seven in the morning in Zurich", () => {
  // Winter: Zurich is one hour ahead of UTC. Summer: two.
  assert.equal(isQuietHour(new Date("2026-12-09T20:59:00Z")), false);
  assert.equal(isQuietHour(new Date("2026-12-09T21:00:00Z")), true);
  assert.equal(isQuietHour(new Date("2026-12-10T05:59:00Z")), true);
  assert.equal(isQuietHour(new Date("2026-12-10T06:00:00Z")), false);
  assert.equal(isQuietHour(new Date("2026-07-01T19:59:00Z")), false);
  assert.equal(isQuietHour(new Date("2026-07-01T20:00:00Z")), true);
  assert.equal(isQuietHour(new Date("2026-07-02T04:59:00Z")), true);
  assert.equal(isQuietHour(new Date("2026-07-02T05:00:00Z")), false);
});

// ------------------------------------------------------------------ client

function createFakeFetch(answer, status = 200) {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url: String(url), body: JSON.parse(init.body) });

    return new Response(JSON.stringify(answer), {
      status,
      headers: { "content-type": "application/json" },
    });
  };

  return { requests, fetchImpl };
}

test("the webhook secret follows from the token and uses allowed characters", () => {
  const secret = getWebhookSecret("123:abc");

  assert.match(secret, /^[A-Za-z0-9_-]{1,256}$/);
  assert.equal(secret, getWebhookSecret("123:abc"));
  assert.notEqual(secret, getWebhookSecret("123:abd"));
  assert.equal(secret.includes("abc"), false);
});

test("a message is sent as HTML, without link preview, silently when asked", async () => {
  const { requests, fetchImpl } = createFakeFetch({ ok: true, result: { message_id: 77 } });
  const telegram = createTelegramClient("123:abc", { fetchImpl });
  const messageId = await telegram.sendMessage(
    OWNER_CHAT,
    { text: "<b>Hello</b>" },
    { silent: true },
  );

  assert.equal(messageId, 77);
  assert.equal(requests[0].url, "https://api.telegram.org/bot123:abc/sendMessage");
  assert.deepEqual(requests[0].body, {
    chat_id: OWNER_CHAT,
    text: "<b>Hello</b>",
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    disable_notification: true,
  });
});

test("a refusal by Telegram is reported without the bot token", async () => {
  const { fetchImpl } = createFakeFetch(
    { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" },
    403,
  );
  const telegram = createTelegramClient("123:abc", { fetchImpl });

  await assert.rejects(
    () => telegram.sendMessage(OWNER_CHAT, { text: "Hello" }),
    (error) => {
      assert.match(error.message, /bot was blocked by the user/);
      assert.equal(error.message.includes("123:abc"), false);
      assert.equal(error.retryable, false);
      return true;
    },
  );
});

test("rewriting a message with the same content is not an error", async () => {
  const { fetchImpl } = createFakeFetch(
    { ok: false, error_code: 400, description: "Bad Request: message is not modified" },
    400,
  );
  const telegram = createTelegramClient("123:abc", { fetchImpl });

  await telegram.editMessage(OWNER_CHAT, 5, { text: "Same" });
});

// ----------------------------------------------------------------- pairing

// The one settings row the connection lives in.
function createSettingsDatabase() {
  const rows = new Map();

  return {
    rows,
    from(table) {
      assert.equal(table, "app_settings");

      return {
        select() {
          return {
            eq(_column, key) {
              return {
                async maybeSingle() {
                  return { data: rows.get(key) ?? null, error: null };
                },
              };
            },
          };
        },
        async upsert(row) {
          rows.set(row.key, structuredClone(row));
          return { error: null };
        },
      };
    },
  };
}

test("a pairing code connects one chat, once", async () => {
  const database = createSettingsDatabase();
  const pairing = await startPairing(
    database,
    { botUsername: "sieve_bot", appUrl: BASE_URL },
    NOW,
  );

  assert.equal(pairing.link, `https://t.me/sieve_bot?start=${pairing.code}`);
  assert.match(pairing.code, /^[A-Za-z0-9_-]{1,64}$/);
  // The code itself is not kept.
  assert.equal(JSON.stringify([...database.rows.values()]).includes(pairing.code), false);

  assert.equal(await completePairing(database, "wrong-code", 999, NOW), false);
  assert.equal((await loadTelegramConnection(database)).chatId, null);

  assert.equal(await completePairing(database, pairing.code, OWNER_CHAT, NOW), true);

  const connection = await loadTelegramConnection(database);

  assert.equal(connection.chatId, OWNER_CHAT);
  assert.equal(connection.pairedAt, NOW.toISOString());
  assert.equal(connection.appUrl, BASE_URL);

  // Used once: the same code does not connect another chat.
  assert.equal(await completePairing(database, pairing.code, 999, NOW), false);
  assert.equal((await loadTelegramConnection(database)).chatId, OWNER_CHAT);
});

test("a pairing code stops working after a quarter of an hour, and when a new one is made", async () => {
  const database = createSettingsDatabase();
  const first = await startPairing(database, { botUsername: "sieve_bot", appUrl: BASE_URL }, NOW);
  const sixteenMinutesLater = new Date(NOW.getTime() + 16 * 60_000);

  assert.equal(
    await completePairing(database, first.code, OWNER_CHAT, sixteenMinutesLater),
    false,
  );

  const second = await startPairing(database, { botUsername: "sieve_bot", appUrl: BASE_URL }, NOW);

  assert.equal(await completePairing(database, first.code, OWNER_CHAT, NOW), false);
  assert.equal(await completePairing(database, second.code, OWNER_CHAT, NOW), true);

  await disconnectTelegram(database, NOW);
  assert.equal((await loadTelegramConnection(database)).chatId, null);
});

// ---------------------------------------------------------------- the bot

// A library of papers in memory and a Telegram that records what it is sent.
function createBot({
  papers = [createPaper()],
  chatId = OWNER_CHAT,
  pairingCode = null,
  answersFail = false,
} = {}) {
  const library = new Map(papers.map((paper) => [paper.id, { ...paper }]));
  const sent = [];
  const edits = [];
  const answers = [];
  const cards = [];
  const listed = new Map();
  let nextMessageId = 100;
  const waiting = () =>
    [...library.values()].filter((paper) => isWaiting(paper, NOW));
  const deps = {
    chatId,
    baseUrl: BASE_URL,
    now: NOW,
    async pair(code, pairedChatId) {
      if (pairingCode === null || code !== pairingCode) {
        return false;
      }

      deps.chatId = pairedChatId;
      return true;
    },
    telegram: {
      async sendMessage(toChatId, message) {
        nextMessageId += 1;
        sent.push({ chatId: toChatId, messageId: nextMessageId, ...message });
        return nextMessageId;
      },
      async editMessage(inChatId, messageId, message) {
        edits.push({ chatId: inChatId, messageId, ...message });
      },
      async answerCallback(id, text) {
        if (answersFail) {
          throw new Error("Bad Request: query is too old");
        }

        answers.push({ id, text });
      },
    },
    store: {
      async loadPaper(paperId) {
        return library.get(paperId) ?? null;
      },
      async decide(paperId, action) {
        const paper = library.get(paperId);

        if (!paper) {
          return null;
        }

        const change = describeVerdictChange(action, "telegram", NOW);

        paper.verdict = change.verdict;
        paper.snoozed_until = change.snoozed_until;
        paper.verdict_source = change.verdict_source;
        return paper;
      },
      async nextWaiting() {
        return (
          waiting().sort(
            (left, right) => (right.relevance_score ?? 0) - (left.relevance_score ?? 0),
          )[0] ?? null
        );
      },
      async likelySkips() {
        return waiting().filter((paper) => paper.relevance_label === "skip");
      },
      async markListed(paperIds, listedAt) {
        for (const paperId of paperIds) {
          listed.set(paperId, listedAt.getTime());
        }
      },
      async skipListed(listedAt) {
        const skipped = waiting().filter(
          (paper) => listed.get(paper.id) === listedAt.getTime(),
        );

        for (const paper of skipped) {
          paper.verdict = "skip";
          paper.verdict_source = "telegram_bulk";
        }

        return skipped.length;
      },
      async undoSkippedList() {
        const skipped = [...library.values()].filter(
          (paper) => paper.verdict_source === "telegram_bulk",
        );

        for (const paper of skipped) {
          paper.verdict = null;
          paper.verdict_source = null;
        }

        return skipped.length;
      },
      async counts() {
        return {
          waiting: waiting().length,
          waitingByLabel: { read: 1, skim: 0, skip: 0 },
          later: 0,
          saved: 0,
          skipped: 0,
          beingRead: 0,
        };
      },
      async rememberCard(paperId, messageId) {
        cards.push({ paperId, messageId });
      },
      async addPaper(url) {
        if (!url.includes("arxiv.org")) {
          return { status: "invalid_url", error: "Only arXiv links can be added." };
        }

        const added = createPaper({
          id: "99999999-2222-4333-8444-555555555555",
          arxiv_id: url.split("/").at(-1),
          processing_status: "pending",
        });

        library.set(added.id, added);
        return { status: "accepted", paperId: added.id, arxivId: added.arxiv_id };
      },
    },
  };

  return { deps, library, sent, edits, answers, cards };
}

let lastUpdateId = 1_000;

function message(text, chatId = OWNER_CHAT) {
  lastUpdateId += 1;

  return {
    update_id: lastUpdateId,
    message: {
      message_id: 1,
      chat: { id: chatId, type: "private" },
      from: { id: chatId },
      text,
    },
  };
}

function tap(action, { fromId = OWNER_CHAT, messageId = 50 } = {}) {
  lastUpdateId += 1;

  return {
    update_id: lastUpdateId,
    callback_query: {
      id: `tap-${lastUpdateId}`,
      from: { id: fromId },
      data: buildCallbackData(action),
      message: { message_id: messageId, chat: { id: fromId } },
    },
  };
}

test("Save sets the verdict and collapses the card to one line with Undo", async () => {
  const bot = createBot();
  const outcome = await handleUpdate(
    bot.deps,
    tap({ type: "verdict", action: "save", paperId: PAPER_ID }),
  );

  assert.equal(outcome.result, "handled");
  assert.equal(bot.library.get(PAPER_ID).verdict, "save");
  assert.equal(bot.answers[0].text, "Saved");
  assert.equal(bot.edits.length, 1);
  assert.equal(bot.edits[0].messageId, 50);
  assert.match(bot.edits[0].text, /^<b>Saved<\/b> · /);
  assert.deepEqual(buttonTexts(bot.edits[0]), ["Undo", "Next"]);
});

test("Undo brings the full card back", async () => {
  const bot = createBot({ papers: [createPaper({ verdict: "skip" })] });

  await handleUpdate(bot.deps, tap({ type: "verdict", action: "clear", paperId: PAPER_ID }));

  assert.equal(bot.library.get(PAPER_ID).verdict, null);
  assert.ok(buttonTexts(bot.edits[0]).includes("Save"));
  assert.match(bot.edits[0].text, /In short:/);
});

test("Later hides the paper for a week", async () => {
  const bot = createBot();

  await handleUpdate(bot.deps, tap({ type: "verdict", action: "later", paperId: PAPER_ID }));

  assert.equal(bot.library.get(PAPER_ID).verdict, null);
  assert.equal(bot.library.get(PAPER_ID).snoozed_until, "2026-12-16T10:00:00.000Z");
  assert.match(bot.edits[0].text, /Later, back on 16 Dec/);
});

test("a button pressed by anyone but the owner does nothing", async () => {
  const bot = createBot();
  const outcome = await handleUpdate(
    bot.deps,
    tap({ type: "verdict", action: "skip", paperId: PAPER_ID }, { fromId: 666 }),
  );

  assert.equal(outcome.result, "ignored");
  assert.equal(bot.library.get(PAPER_ID).verdict, null);
  assert.deepEqual([bot.sent, bot.edits, bot.answers], [[], [], []]);
});

test("a message from a stranger gets no answer", async () => {
  const bot = createBot();

  for (const text of ["/next", "/status", "/start", "https://arxiv.org/abs/2612.09999"]) {
    const outcome = await handleUpdate(bot.deps, message(text, 666));

    assert.equal(outcome.result, "ignored");
  }

  assert.equal(bot.sent.length, 0);
  assert.equal(bot.library.size, 1);
});

test("while no chat is connected the bot answers nobody", async () => {
  const bot = createBot({ chatId: null });

  assert.equal((await handleUpdate(bot.deps, message("/next"))).result, "ignored");
  assert.equal(
    (await handleUpdate(bot.deps, tap({ type: "next" }))).result,
    "ignored",
  );
  assert.equal(bot.sent.length, 0);
});

test("the pairing code connects the chat that sends it", async () => {
  const bot = createBot({ chatId: null, pairingCode: "c0de" });
  const wrong = await handleUpdate(bot.deps, message("/start nope", 777));

  assert.equal(wrong.result, "ignored");
  assert.equal(bot.sent.length, 0);

  const right = await handleUpdate(bot.deps, message("/start c0de", 777));

  assert.equal(right.result, "paired");
  assert.equal(bot.deps.chatId, 777);
  assert.match(bot.sent[0].text, /Connected/);
  assert.equal(bot.sent[0].chatId, 777);
});

test("/next sends the best waiting paper and remembers its card", async () => {
  const better = createPaper({
    id: "22222222-2222-4333-8444-555555555555",
    title: "The better paper",
    relevance_score: 5,
  });
  const bot = createBot({ papers: [createPaper(), better] });

  await handleUpdate(bot.deps, message("/next"));

  assert.match(bot.sent[0].text, /The better paper/);
  assert.deepEqual(bot.cards, [{ paperId: better.id, messageId: bot.sent[0].messageId }]);
});

test("/next says so when nothing waits, and the Next button works the same", async () => {
  const bot = createBot({ papers: [createPaper({ verdict: "save" })] });

  await handleUpdate(bot.deps, message("/next"));
  await handleUpdate(bot.deps, tap({ type: "next" }));

  assert.deepEqual(
    bot.sent.map((sent) => sent.text),
    ["Nothing waits for a decision.", "Nothing waits for a decision."],
  );
});

test("the likely skips are skipped together and can be brought back", async () => {
  const skips = [1, 2, 3].map((number) =>
    createPaper({
      id: `0000000${number}-2222-4333-8444-555555555555`,
      title: `Skip ${number}`,
      relevance_label: "skip",
      relevance_score: 1,
    }),
  );
  const bot = createBot({ papers: [createPaper(), ...skips] });

  await handleUpdate(bot.deps, message("/skips"));

  assert.match(bot.sent[0].text, /3 likely skips/);

  const skipAll = bot.sent[0].reply_markup.inline_keyboard[0][0].callback_data;

  await handleUpdate(bot.deps, tap(parseCallbackData(skipAll)));

  assert.deepEqual(
    [...bot.library.values()].map((paper) => paper.verdict),
    [null, "skip", "skip", "skip"],
  );
  assert.match(bot.edits[0].text, /Skipped 3 papers/);

  const undo = bot.edits[0].reply_markup.inline_keyboard[0][0].callback_data;

  await handleUpdate(bot.deps, tap(parseCallbackData(undo)));

  assert.deepEqual(
    [...bot.library.values()].map((paper) => paper.verdict),
    [null, null, null, null],
  );
  assert.match(bot.edits[1].text, /Brought back 3 papers/);
});

test("Skip under a long list skips the papers it named and no others", async () => {
  const bot = createBot({ papers: createSkips(14) });

  await handleUpdate(bot.deps, message("/skips"));

  assert.match(bot.sent[0].text, /12 of 14 likely skips/);

  const skip = bot.sent[0].reply_markup.inline_keyboard[0][0].callback_data;

  await handleUpdate(bot.deps, tap(parseCallbackData(skip)));

  const verdicts = [...bot.library.values()].map((paper) => paper.verdict);

  assert.deepEqual(verdicts.slice(0, 12), Array(12).fill("skip"));
  assert.deepEqual(verdicts.slice(12), [null, null]);
  assert.match(bot.edits[0].text, /Skipped 12 papers/);
});

test("a tap counts even when Telegram no longer takes the answer to it", async () => {
  const bot = createBot({ answersFail: true });
  const outcome = await handleUpdate(
    bot.deps,
    tap({ type: "verdict", action: "save", paperId: PAPER_ID }),
  );

  assert.equal(outcome.result, "handled");
  assert.equal(bot.library.get(PAPER_ID).verdict, "save");
  assert.match(bot.edits[0].text, /^<b>Saved<\/b> · /);
});

test("Skip all under a list that is out of date skips nothing", async () => {
  const bot = createBot({
    papers: [createPaper({ relevance_label: "skip" })],
  });

  await handleUpdate(
    bot.deps,
    tap({ type: "skip_all", listedAt: new Date("2026-12-01T00:00:00Z") }),
  );

  assert.equal(bot.library.get(PAPER_ID).verdict, null);
  assert.match(bot.answers[0].text, /out of date/);
  assert.equal(bot.edits.length, 0);
});

test("a link adds the paper as saved and asks for it to be read", async () => {
  const bot = createBot();
  const outcome = await handleUpdate(
    bot.deps,
    message("look at this https://arxiv.org/abs/2612.09999"),
  );
  const added = bot.library.get("99999999-2222-4333-8444-555555555555");

  assert.deepEqual(outcome, { result: "handled", startWorker: true });
  assert.equal(added.arxiv_id, "2612.09999");
  assert.equal(added.verdict, "save");
  assert.match(bot.sent[0].text, /Added arXiv 2612\.09999 and saved it/);
});

test("a bare arXiv number is understood, other text is not", async () => {
  const bot = createBot();

  await handleUpdate(bot.deps, message("2612.09999"));
  await handleUpdate(bot.deps, message("what is new?"));
  await handleUpdate(bot.deps, message("https://example.com/paper"));

  assert.match(bot.sent[0].text, /Added arXiv 2612\.09999/);
  assert.match(bot.sent[1].text, /I did not understand that/);
  assert.match(bot.sent[2].text, /I could not add that\. Only arXiv links can be added\./);
});

test("/status reports the counts", async () => {
  const bot = createBot();

  await handleUpdate(bot.deps, message("/status"));

  assert.match(bot.sent[0].text, /<b>1 waiting<\/b>/);
});
