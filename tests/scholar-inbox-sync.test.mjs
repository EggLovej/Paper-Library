import assert from "node:assert/strict";
import test from "node:test";

import { ExternalRequestError } from "../lib/external-request.ts";
import {
  ScholarInboxLoginError,
  createScholarInboxSessionClient,
  normalizeTitle,
  pickSearchResult,
} from "../lib/scholar-inbox/client.ts";
import {
  parseScholarInboxLoginKey,
  parseScholarInboxSyncMode,
  scholarInboxSyncRunsHere,
} from "../lib/scholar-inbox/config.ts";
import { describePaperSync } from "../lib/scholar-inbox/status.ts";
import {
  GIVE_UP_AFTER_MS,
  INITIAL_SYNC_STATE,
  MAX_CONSECUTIVE_FAILURES,
  WORST_CASE_RATING_MS,
  syncScholarInboxRatings,
} from "../lib/scholar-inbox/sync.ts";

const NOW = new Date("2026-12-26T12:00:00.000Z");
const LOGIN_KEY = "0123456789abcdef0123456789abcdef";

function rating(overrides = {}) {
  const { paper, ...rest } = overrides;

  return {
    paperId: "paper-1",
    wantedRating: 1,
    wantedAt: "2026-12-26T11:50:00.000Z",
    scholarPaperId: null,
    attempts: 0,
    firstAttemptAt: null,
    paper:
      paper === null
        ? null
        : {
            arxivId: "2612.00001",
            title: "A Paper About Retrieval",
            sourcePaperId: null,
            ...paper,
          },
    ...rest,
  };
}

// A database that only remembers what it was asked to do.
function createFakeStore({ due = [], state = INITIAL_SYNC_STATE } = {}) {
  const calls = [];
  const store = {
    state,
    calls,
    named: (name) => calls.filter((call) => call.name === name),
    async loadState() {
      return store.state;
    },
    async saveState(next) {
      store.state = next;
      calls.push({ name: "saveState", state: next });
    },
    async settleDueWhileOff() {
      calls.push({ name: "settleDueWhileOff" });

      return due.length;
    },
    async claimDue(limit) {
      calls.push({ name: "claimDue", limit });

      return due;
    },
    async recordSent(claimed, scholarPaperId) {
      calls.push({ name: "recordSent", paperId: claimed.paperId, rating: claimed.wantedRating, scholarPaperId });
    },
    async recordLogged(claimed, scholarPaperId) {
      calls.push({ name: "recordLogged", paperId: claimed.paperId, scholarPaperId });
    },
    async recordNotFound(claimed) {
      calls.push({ name: "recordNotFound", paperId: claimed.paperId });
    },
    async recordFailed(claimed, error) {
      calls.push({ name: "recordFailed", paperId: claimed.paperId, error });
    },
    async retryLater(claimed, at, error, scholarPaperId) {
      calls.push({ name: "retryLater", paperId: claimed.paperId, at, error, scholarPaperId });
    },
    async log(event) {
      calls.push({ name: "log", ...event });
    },
  };

  return store;
}

// A Scholar Inbox that knows the papers it is given and can be made to fail.
function createFakeClient({ known = {}, knownWithoutAsking = {}, failFind, failSend } = {}) {
  const requests = [];

  return {
    requests,
    knownPaperId(paper) {
      return knownWithoutAsking[paper.arxivId] ?? null;
    },
    async findPaperId(paper) {
      requests.push({ name: "find", arxivId: paper.arxivId });

      if (failFind) {
        throw failFind();
      }

      return known[paper.arxivId] ?? null;
    },
    async sendRating(scholarPaperId, value) {
      requests.push({ name: "send", scholarPaperId, rating: value });

      if (failSend) {
        throw failSend(scholarPaperId);
      }
    },
  };
}

const outage = () =>
  new ExternalRequestError({
    service: "scholar_inbox",
    code: "UPSTREAM_SERVER_ERROR",
    message: "Scholar Inbox is temporarily unavailable (HTTP 503).",
    retryable: true,
    status: 503,
  });
const refusal = () =>
  new ExternalRequestError({
    service: "scholar_inbox",
    code: "UPSTREAM_CLIENT_ERROR",
    message: "Scholar Inbox rejected the request (HTTP 404).",
    retryable: false,
    status: 404,
  });

const run = (options) => syncScholarInboxRatings({ now: () => NOW, ...options });

test("with sync off, ratings that come due are set aside and nothing is contacted", async () => {
  const store = createFakeStore({ due: [rating(), rating({ paperId: "paper-2" })] });
  const client = createFakeClient();
  const outcome = await run({ mode: "off", store, client });

  assert.equal(outcome.setAside, 2);
  assert.deepEqual(store.calls.map((call) => call.name), ["settleDueWhileOff"]);
  assert.equal(client.requests.length, 0);
});

test("while sending is paused nothing is handed out", async () => {
  const store = createFakeStore({
    due: [rating()],
    state: { pausedAt: "2026-12-25T08:00:00.000Z", pauseReason: "test", consecutiveFailures: 5 },
  });
  const client = createFakeClient();
  const outcome = await run({ mode: "on", store, client });

  assert.equal(outcome.paused, true);
  assert.equal(store.named("claimDue").length, 0);
  assert.equal(client.requests.length, 0);
});

test("a dry run without a login key records what it would send and contacts nothing", async () => {
  const store = createFakeStore({ due: [rating({ wantedRating: -1 })] });
  const outcome = await run({ mode: "dry_run", store, client: null });

  assert.equal(outcome.logged, 1);
  assert.deepEqual(store.named("recordLogged"), [
    { name: "recordLogged", paperId: "paper-1", scholarPaperId: null },
  ]);
  assert.deepEqual(store.named("log")[0].metadata, {
    arxivId: "2612.00001",
    rating: -1,
    scholarPaperId: null,
    lookedUp: false,
  });
  assert.equal(outcome.paused, false);
});

test("a dry run with a login key looks the paper up but never rates it", async () => {
  const store = createFakeStore({ due: [rating()] });
  const client = createFakeClient({ known: { "2612.00001": "4159382" } });
  const outcome = await run({ mode: "dry_run", store, client });

  assert.equal(outcome.logged, 1);
  assert.equal(outcome.sent, 0);
  assert.deepEqual(client.requests, [{ name: "find", arxivId: "2612.00001" }]);
  assert.equal(store.named("recordLogged")[0].scholarPaperId, "4159382");
  assert.equal(store.named("log")[0].action, "scholar_inbox_rating_dry_run");
});

test("a paper whose number is known is rated without looking it up", async () => {
  const store = createFakeStore({ due: [rating({ scholarPaperId: "77", wantedRating: -1 })] });
  const client = createFakeClient();
  const outcome = await run({ mode: "on", store, client });

  assert.equal(outcome.sent, 1);
  assert.deepEqual(client.requests, [{ name: "send", scholarPaperId: "77", rating: -1 }]);
  assert.deepEqual(store.named("recordSent"), [
    { name: "recordSent", paperId: "paper-1", rating: -1, scholarPaperId: "77" },
  ]);
  assert.equal(store.named("log")[0].action, "scholar_inbox_rating_sent");
});

test("a paper is looked up first when its number is not known", async () => {
  const store = createFakeStore({ due: [rating()] });
  const client = createFakeClient({ known: { "2612.00001": "4159382" } });

  await run({ mode: "on", store, client });

  assert.deepEqual(client.requests, [
    { name: "find", arxivId: "2612.00001" },
    { name: "send", scholarPaperId: "4159382", rating: 1 },
  ]);
  assert.equal(store.named("recordSent")[0].scholarPaperId, "4159382");
});

test("taking a verdict back removes the rating", async () => {
  const store = createFakeStore({ due: [rating({ scholarPaperId: "77", wantedRating: 0 })] });
  const client = createFakeClient();

  await run({ mode: "on", store, client });

  assert.deepEqual(client.requests, [{ name: "send", scholarPaperId: "77", rating: 0 }]);
});

test("a paper Scholar Inbox does not know yet is looked for again in an hour", async () => {
  const store = createFakeStore({ due: [rating()] });
  const client = createFakeClient();
  const outcome = await run({ mode: "on", store, client });

  assert.equal(outcome.retried, 1);
  assert.equal(client.requests.some((request) => request.name === "send"), false);
  assert.deepEqual(store.named("retryLater"), [
    {
      name: "retryLater",
      paperId: "paper-1",
      at: new Date(NOW.getTime() + 60 * 60_000),
      error: null,
      scholarPaperId: null,
    },
  ]);
  // Not knowing a paper is an answer, not a failure.
  assert.equal(store.named("saveState").length, 0);
});

test("later looks for a paper are further apart", async () => {
  const store = createFakeStore({
    due: [rating({ attempts: 5, firstAttemptAt: "2026-12-23T12:00:00.000Z" })],
  });

  await run({ mode: "on", store, client: createFakeClient() });

  assert.deepEqual(store.named("retryLater")[0].at, new Date(NOW.getTime() + 12 * 60 * 60_000));
});

test("after a week a paper counts as not found", async () => {
  const store = createFakeStore({
    due: [
      rating({
        attempts: 14,
        firstAttemptAt: new Date(NOW.getTime() - GIVE_UP_AFTER_MS).toISOString(),
      }),
    ],
  });
  const outcome = await run({ mode: "on", store, client: createFakeClient() });

  assert.equal(outcome.notFound, 1);
  assert.equal(store.named("recordNotFound").length, 1);
  assert.equal(store.named("retryLater").length, 0);
  assert.equal(store.named("log")[0].action, "scholar_inbox_paper_not_found");
});

test("a rating that fails for the moment is tried again in five minutes", async () => {
  const store = createFakeStore({ due: [rating()] });
  const client = createFakeClient({ known: { "2612.00001": "4159382" }, failSend: outage });
  const outcome = await run({ mode: "on", store, client });

  assert.equal(outcome.retried, 1);
  assert.deepEqual(store.named("retryLater"), [
    {
      name: "retryLater",
      paperId: "paper-1",
      at: new Date(NOW.getTime() + 5 * 60_000),
      error: "Scholar Inbox is temporarily unavailable (HTTP 503).",
      // The number that was just looked up is kept for the next try.
      scholarPaperId: "4159382",
    },
  ]);
  assert.equal(store.state.consecutiveFailures, 1);
  assert.equal(store.state.pausedAt, null);
});

test("a rating Scholar Inbox refuses is marked as failed", async () => {
  const store = createFakeStore({ due: [rating({ scholarPaperId: "77" })] });
  const client = createFakeClient({ failSend: refusal });
  const outcome = await run({ mode: "on", store, client });

  assert.equal(outcome.failed, 1);
  assert.deepEqual(store.named("recordFailed"), [
    { name: "recordFailed", paperId: "paper-1", error: "Scholar Inbox rejected the request (HTTP 404)." },
  ]);
  assert.equal(store.named("retryLater").length, 0);
});

test("a rating that has failed for a week is given up", async () => {
  const store = createFakeStore({
    due: [
      rating({
        scholarPaperId: "77",
        attempts: 30,
        firstAttemptAt: new Date(NOW.getTime() - GIVE_UP_AFTER_MS - 1).toISOString(),
      }),
    ],
  });
  const outcome = await run({ mode: "on", store, client: createFakeClient({ failSend: outage }) });

  assert.equal(outcome.failed, 1);
  assert.equal(store.named("recordFailed").length, 1);
});

test("five failures in a row pause sending and tell the owner once", async () => {
  const due = Array.from({ length: 8 }, (_, index) =>
    rating({ paperId: `paper-${index + 1}`, scholarPaperId: String(100 + index) }),
  );
  const store = createFakeStore({ due });
  const client = createFakeClient({ failSend: outage });
  const notices = [];
  const outcome = await run({
    mode: "on",
    store,
    client,
    notifyOwner: async (text) => {
      notices.push(text);
    },
  });

  assert.equal(outcome.paused, true);
  assert.equal(client.requests.length, MAX_CONSECUTIVE_FAILURES);
  assert.equal(store.state.pausedAt, NOW.toISOString());
  assert.equal(store.state.consecutiveFailures, MAX_CONSECUTIVE_FAILURES);
  assert.match(store.state.pauseReason, /5 requests in a row failed/);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /has stopped/);
  assert.match(notices[0], /resume it in the app/);
  assert.equal(store.named("log").at(-1).action, "scholar_inbox_sync_paused");
});

test("a number that needs no request does not hide an outage", async () => {
  // Papers from a digest carry their number, so no lookup is sent for them.
  // Their failed ratings still have to add up to a pause.
  const due = Array.from({ length: 6 }, (_, index) =>
    rating({ paperId: `paper-${index + 1}`, paper: { arxivId: `2612.0000${index + 1}` } }),
  );
  const store = createFakeStore({ due });
  const client = createFakeClient({
    knownWithoutAsking: Object.fromEntries(due.map((entry, index) => [entry.paper.arxivId, String(900 + index)])),
    failSend: outage,
  });
  const outcome = await run({ mode: "on", store, client });

  assert.equal(outcome.paused, true);
  assert.equal(client.requests.length, MAX_CONSECUTIVE_FAILURES);
  assert.equal(client.requests.every((request) => request.name === "send"), true);
  assert.equal(store.state.consecutiveFailures, MAX_CONSECUTIVE_FAILURES);
  // The number is kept with the rating that is tried again.
  assert.equal(store.named("retryLater")[0].scholarPaperId, "900");
});

test("a dry run records a known number without asking for it", async () => {
  const store = createFakeStore({ due: [rating()] });
  const client = createFakeClient({ knownWithoutAsking: { "2612.00001": "4159382" } });
  const outcome = await run({ mode: "dry_run", store, client });

  assert.equal(outcome.logged, 1);
  assert.equal(client.requests.length, 0);
  assert.equal(store.named("recordLogged")[0].scholarPaperId, "4159382");
});

test("failures are counted across runs, and a success starts the count again", async () => {
  const failing = createFakeStore({
    due: [rating({ scholarPaperId: "77" })],
    state: { pausedAt: null, pauseReason: null, consecutiveFailures: 4 },
  });

  const paused = await run({ mode: "on", store: failing, client: createFakeClient({ failSend: outage }) });

  assert.equal(paused.paused, true);

  const recovering = createFakeStore({
    due: [rating({ scholarPaperId: "77" })],
    state: { pausedAt: null, pauseReason: null, consecutiveFailures: 4 },
  });

  await run({ mode: "on", store: recovering, client: createFakeClient() });

  assert.equal(recovering.state.consecutiveFailures, 0);
  assert.equal(recovering.state.pausedAt, null);
});

test("a login key Scholar Inbox does not accept pauses sending at once", async () => {
  const store = createFakeStore({ due: [rating(), rating({ paperId: "paper-2" })] });
  const client = createFakeClient({ failFind: () => new ScholarInboxLoginError() });
  const notices = [];
  const outcome = await run({
    mode: "on",
    store,
    client,
    notifyOwner: async (text) => {
      notices.push(text);
    },
  });

  assert.equal(outcome.paused, true);
  assert.equal(client.requests.length, 1);
  assert.equal(store.state.pauseReason, "Scholar Inbox did not accept the login key.");
  assert.equal(notices.length, 1);
  // The ratings stay queued for after the pause.
  assert.equal(store.named("recordFailed").length, 0);
  assert.equal(store.named("retryLater").length, 0);
});

test("with sync on and no login key, sending pauses instead of failing every minute", async () => {
  const store = createFakeStore({ due: [rating()] });
  const outcome = await run({ mode: "on", store, client: null });

  assert.equal(outcome.paused, true);
  assert.equal(store.state.pauseReason, "No Scholar Inbox login key is set.");
});

test("the owner not being reachable does not stop the pause", async () => {
  const store = createFakeStore({ due: [rating()] });
  const outcome = await run({
    mode: "on",
    store,
    client: null,
    notifyOwner: async () => {
      throw new Error("Telegram could not be reached.");
    },
  });

  assert.equal(outcome.paused, true);
  assert.notEqual(store.state.pausedAt, null);
});

test("a rating that no longer fits into the invocation is left for the next run", async () => {
  const store = createFakeStore({
    due: [rating({ scholarPaperId: "77" }), rating({ paperId: "paper-2", scholarPaperId: "78" })],
  });
  const client = createFakeClient();
  let clock = NOW.getTime();
  const outcome = await syncScholarInboxRatings({
    mode: "on",
    store,
    client: {
      ...client,
      async sendRating(id, value) {
        clock += 20_000;

        return client.sendRating(id, value);
      },
    },
    now: () => new Date(clock),
    deadlineMs: NOW.getTime() + WORST_CASE_RATING_MS + 10_000,
  });

  assert.equal(outcome.sent, 1);
  assert.deepEqual(client.requests, [{ name: "send", scholarPaperId: "77", rating: 1 }]);
});

test("a paper that was deleted in the meantime is passed over", async () => {
  const store = createFakeStore({
    due: [rating({ paper: null }), rating({ paperId: "paper-2", scholarPaperId: "78" })],
  });
  const client = createFakeClient();
  const outcome = await run({ mode: "on", store, client });

  assert.equal(outcome.sent, 1);
  assert.equal(client.requests.length, 1);
});

test("the login key never reaches a stored error", async () => {
  const store = createFakeStore({ due: [rating({ scholarPaperId: "77" })] });
  const client = createFakeClient({
    failSend: () => new Error(`request to /api/login/${LOGIN_KEY}/ failed`),
  });

  await run({ mode: "on", store, client, secrets: [LOGIN_KEY] });

  const stored = JSON.stringify(store.calls);

  assert.equal(stored.includes(LOGIN_KEY), false);
  assert.match(store.named("retryLater")[0].error, /\[REDACTED\]/);
});

test("the mode comes from the environment, and a typing mistake switches the sync off", () => {
  assert.equal(parseScholarInboxSyncMode(undefined), "dry_run");
  assert.equal(parseScholarInboxSyncMode("  "), "dry_run");
  assert.equal(parseScholarInboxSyncMode("ON"), "on");
  assert.equal(parseScholarInboxSyncMode("dry-run"), "dry_run");
  assert.equal(parseScholarInboxSyncMode("off"), "off");
  assert.equal(parseScholarInboxSyncMode("yes"), "off");
});

test("only the live site works through the queue", () => {
  // On Vercel: the production deployment, whatever else is set.
  assert.equal(scholarInboxSyncRunsHere({ VERCEL_ENV: "production" }), true);
  assert.equal(scholarInboxSyncRunsHere({ VERCEL_ENV: "production", SCHOLAR_INBOX_SYNC: "off" }), true);
  // A preview shares the live database but not its settings.
  assert.equal(scholarInboxSyncRunsHere({ VERCEL_ENV: "preview" }), false);
  assert.equal(scholarInboxSyncRunsHere({ VERCEL_ENV: "preview", SCHOLAR_INBOX_SYNC: "on" }), false);
  assert.equal(scholarInboxSyncRunsHere({ VERCEL_ENV: "development", SCHOLAR_INBOX_SYNC: "dry_run" }), false);
  // Elsewhere: only where the sync was switched on for this copy on purpose.
  assert.equal(scholarInboxSyncRunsHere({}), false);
  assert.equal(scholarInboxSyncRunsHere({ SCHOLAR_INBOX_SYNC: "  " }), false);
  assert.equal(scholarInboxSyncRunsHere({ SCHOLAR_INBOX_SYNC: "dry_run" }), true);
  assert.equal(scholarInboxSyncRunsHere({ VERCEL_ENV: "", SCHOLAR_INBOX_SYNC: "on" }), true);
});

test("the login key may be given alone or as a whole digest link", () => {
  assert.equal(parseScholarInboxLoginKey(undefined), null);
  assert.equal(parseScholarInboxLoginKey(""), null);
  assert.equal(parseScholarInboxLoginKey(` ${LOGIN_KEY} `), LOGIN_KEY);
  assert.equal(
    parseScholarInboxLoginKey(
      `https://www.scholar-inbox.com/login?sha_key=${LOGIN_KEY}&date=12-03-2026&paper_id=101`,
    ),
    LOGIN_KEY,
  );
  assert.equal(parseScholarInboxLoginKey("https://www.scholar-inbox.com/login"), null);
});

// --- the client that talks to Scholar Inbox ---------------------------------

// Stands in for Scholar Inbox: answers by path and remembers every request.
function createFakeScholarInbox(routes = {}) {
  const requests = [];
  const fetchImpl = async (url, init = {}) => {
    const path = new URL(url).pathname.replace("/api", "");
    const body = init.body ? JSON.parse(init.body) : undefined;

    requests.push({
      method: init.method ?? "GET",
      path,
      body,
      cookie: init.headers?.Cookie ?? null,
    });

    if (path.startsWith("/login/")) {
      const answer = routes.login ?? { status: 200, cookie: "session=abc123; Path=/; HttpOnly" };

      return new Response(JSON.stringify({ success: answer.status === 200 }), {
        status: answer.status,
        headers: {
          "content-type": "application/json",
          ...(answer.cookie ? { "set-cookie": answer.cookie } : {}),
        },
      });
    }

    const route = Object.entries(routes).find(([prefix]) => path.startsWith(prefix));
    const answer = route ? route[1](body, path) : { status: 404, json: { success: false } };

    return new Response(
      answer.text ?? JSON.stringify(answer.json ?? {}),
      {
        status: answer.status ?? 200,
        headers: { "content-type": answer.text ? "text/html" : "application/json" },
      },
    );
  };

  return { requests, fetchImpl };
}

const PAPER = { arxivId: "2612.00001", title: "A Paper About Retrieval", sourcePaperId: null };

test("the client signs in once and rates the way the website does", async () => {
  const { requests, fetchImpl } = createFakeScholarInbox({
    "/make_rating/": () => ({ json: { success: true } }),
  });
  const client = createScholarInboxSessionClient(LOGIN_KEY, { fetchImpl });

  await client.sendRating("4159382", 1);
  await client.sendRating("4159383", -1);

  assert.deepEqual(
    requests.map((request) => `${request.method} ${request.path}`),
    [`GET /login/${LOGIN_KEY}/`, "POST /make_rating/", "POST /make_rating/"],
  );
  assert.deepEqual(requests[1].body, { rating: 1, id: "4159382" });
  assert.deepEqual(requests[2].body, { rating: -1, id: "4159383" });
  assert.equal(requests[1].cookie, "session=abc123");
});

test("a paper's number from the digest link is used as it is", async () => {
  const { requests, fetchImpl } = createFakeScholarInbox();
  const client = createScholarInboxSessionClient(LOGIN_KEY, { fetchImpl });

  assert.equal(client.knownPaperId({ ...PAPER, sourcePaperId: "4159382" }), "4159382");
  assert.equal(client.knownPaperId({ ...PAPER, sourcePaperId: "Abdali2026ARXIV_A_Paper.pdf" }), null);
  assert.equal(client.knownPaperId(PAPER), null);
  assert.equal(await client.findPaperId({ ...PAPER, sourcePaperId: "4159382" }), "4159382");
  assert.equal(requests.length, 0);
});

test("a paper known by its file name is looked up by that name", async () => {
  const { requests, fetchImpl } = createFakeScholarInbox({
    "/papers/": () => ({
      json: { success: true, paper_id: 4646972, paper: { arxiv_id: "2612.00001v2", title: "A Paper About Retrieval" } },
    }),
  });
  const client = createScholarInboxSessionClient(LOGIN_KEY, { fetchImpl });
  const found = await client.findPaperId({
    ...PAPER,
    sourcePaperId: "Abdali2026ARXIV_A_Paper_About_Retrieval.pdf",
  });

  assert.equal(found, "4646972");
  assert.equal(requests[1].path, "/papers/Abdali2026ARXIV_A_Paper_About_Retrieval");
});

test("a file name that leads to a different paper is not used", async () => {
  const { requests, fetchImpl } = createFakeScholarInbox({
    "/papers/": () => ({ json: { success: true, paper_id: 999, paper: { arxiv_id: "2501.99999" } } }),
    "/search": () => ({ json: { success: true, digest_df: [] } }),
  });
  const client = createScholarInboxSessionClient(LOGIN_KEY, { fetchImpl });
  const found = await client.findPaperId({ ...PAPER, sourcePaperId: "Other2026ARXIV_Something.pdf" });

  assert.equal(found, null);
  // The paper is then searched for by its title.
  assert.equal(requests.at(-1).path, "/search");
});

test("a paper added by hand is searched for by title and matched by its arXiv id", async () => {
  const { requests, fetchImpl } = createFakeScholarInbox({
    "/search": () => ({
      json: {
        success: true,
        digest_df: [
          { paper_id: 1, title: "A Paper About Retrieval", arxiv_id: "2401.11111" },
          { paper_id: 2, title: "A paper about retrieval (extended)", arxiv_id: "2612.00001" },
        ],
      },
    }),
  });
  const client = createScholarInboxSessionClient(LOGIN_KEY, { fetchImpl });

  assert.equal(await client.findPaperId(PAPER), "2");
  assert.deepEqual(requests.at(-1).body, {
    mode: "text",
    q: "A Paper About Retrieval",
    p: 0,
    n_results: 10,
    searchIn: ["title"],
    show: ["all"],
    orderBy: "query match",
    correct_search_prompt: false,
    include: ["papers"],
  });
});

test("search results are matched by arXiv id first, then by exactly the same title", () => {
  const byTitle = [
    { paper_id: 5, title: "Another Paper" },
    { paper_id: 6, title: "A  paper about retrieval!" },
  ];

  assert.equal(pickSearchResult(byTitle, PAPER), "6");
  assert.equal(pickSearchResult([{ paper_id: 7, title: "A Paper About Retrieval II" }], PAPER), null);
  // The same title under another arXiv id is another paper.
  assert.equal(
    pickSearchResult([{ paper_id: 8, title: "A Paper About Retrieval", arxiv_id: "2401.11111" }], PAPER),
    null,
  );
  assert.equal(pickSearchResult([{ paper_id: 0, arxiv_id: "2612.00001" }], PAPER), null);
  assert.equal(pickSearchResult(undefined, PAPER), null);
  assert.equal(pickSearchResult(byTitle, { ...PAPER, title: null }), null);
  assert.equal(normalizeTitle("Résumé: A “Test”"), normalizeTitle("resume a test"));
});

test("a login key that is turned down is reported as such, and never by its value", async () => {
  const refused = createFakeScholarInbox({ login: { status: 401 } });
  const client = createScholarInboxSessionClient(LOGIN_KEY, { fetchImpl: refused.fetchImpl });

  await assert.rejects(client.sendRating("1", 1), (error) => {
    assert.equal(error instanceof ScholarInboxLoginError, true);
    assert.equal(error.retryable, false);
    assert.equal(error.message.includes(LOGIN_KEY), false);

    return true;
  });

  const noSession = createFakeScholarInbox({ login: { status: 200, cookie: null } });
  const second = createScholarInboxSessionClient(LOGIN_KEY, { fetchImpl: noSession.fetchImpl });

  await assert.rejects(second.findPaperId(PAPER), ScholarInboxLoginError);
});

test("a session that stops being accepted counts as a login problem", async () => {
  const { fetchImpl } = createFakeScholarInbox({
    "/make_rating/": () => ({ status: 403, json: { success: false } }),
  });
  const client = createScholarInboxSessionClient(LOGIN_KEY, { fetchImpl });

  await assert.rejects(client.sendRating("1", 1), ScholarInboxLoginError);
});

test("a rating counts as sent only when Scholar Inbox says so", async () => {
  const cases = [
    [{ status: 503, json: {} }, (error) => error.retryable === true && error.status === 503],
    [{ status: 404, json: {} }, (error) => error.retryable === false && error.status === 404],
    [{ json: { success: false } }, (error) => error.retryable === false && /did not accept the rating/.test(error.message)],
    [{ text: "<!doctype html><title>Sign in</title>" }, (error) => error.code === "UPSTREAM_INVALID_RESPONSE"],
  ];

  for (const [answer, check] of cases) {
    const { fetchImpl } = createFakeScholarInbox({ "/make_rating/": () => answer });
    const client = createScholarInboxSessionClient(LOGIN_KEY, { fetchImpl });

    await assert.rejects(client.sendRating("1", 1), (error) => check(error));
  }

  const { fetchImpl } = createFakeScholarInbox({ "/make_rating/": () => ({ json: {} }) });

  await createScholarInboxSessionClient(LOGIN_KEY, { fetchImpl }).sendRating("1", 0);
});

test("a failed login is tried again by the next request", async () => {
  let logins = 0;
  const base = createFakeScholarInbox({ "/make_rating/": () => ({ json: { success: true } }) });
  const fetchImpl = async (url, init) => {
    if (new URL(url).pathname.includes("/login/")) {
      logins += 1;

      if (logins === 1) {
        return new Response("{}", { status: 503, headers: { "content-type": "application/json" } });
      }
    }

    return base.fetchImpl(url, init);
  };
  const client = createScholarInboxSessionClient(LOGIN_KEY, { fetchImpl });

  await assert.rejects(client.sendRating("1", 1), (error) => error.retryable === true);
  await client.sendRating("1", 1);

  assert.equal(logins, 2);
});

// --- what the owner reads about a paper -------------------------------------

function syncInfo(overrides = {}) {
  return {
    status: "waiting",
    wanted_rating: 1,
    sent_rating: null,
    send_after: "2026-12-26T12:08:00.000Z",
    sent_at: null,
    attempts: 0,
    last_error: null,
    updated_at: "2026-12-26T11:58:00.000Z",
    ...overrides,
  };
}

test("the chip counts down to the moment a rating is sent", () => {
  assert.equal(describePaperSync(syncInfo(), NOW).label, "Sends in 8 min");
  assert.equal(
    describePaperSync(syncInfo({ send_after: "2026-12-26T12:00:20.000Z" }), NOW).label,
    "Sends in 1 min",
  );
  assert.equal(
    describePaperSync(syncInfo({ send_after: "2026-12-26T11:59:00.000Z" }), NOW).label,
    "Sending",
  );
});

test("the chip tells looking for a paper from trying a rating again", () => {
  assert.equal(describePaperSync(syncInfo({ attempts: 2 }), NOW).label, "Looking up");

  const retrying = describePaperSync(
    syncInfo({ attempts: 2, last_error: "Scholar Inbox is temporarily unavailable (HTTP 503)." }),
    NOW,
  );

  assert.equal(retrying.label, "Trying again");
  assert.match(retrying.detail, /HTTP 503/);
});

test("the chip says what Scholar Inbox has, and nothing when it was never told", () => {
  const up = describePaperSync(syncInfo({ status: "synced", send_after: null, sent_rating: 1 }), NOW);

  assert.equal(up.label, "Synced");
  assert.equal(up.tone, "good");
  assert.match(up.detail, /thumbs-up/);
  assert.match(
    describePaperSync(syncInfo({ status: "synced", send_after: null, wanted_rating: 0, sent_rating: 0 }), NOW).detail,
    /removed/,
  );
  // A verdict taken back before anything was sent leaves nothing to show.
  assert.equal(
    describePaperSync(syncInfo({ status: "synced", send_after: null, wanted_rating: 0 }), NOW),
    null,
  );
});

test("the chip names the states in which nothing was sent", () => {
  const labels = Object.fromEntries(
    ["logged", "off", "not_found", "failed"].map((status) => [
      status,
      describePaperSync(syncInfo({ status, send_after: null, wanted_rating: -1 }), NOW),
    ]),
  );

  assert.equal(labels.logged.label, "Dry run");
  assert.match(labels.logged.detail, /thumbs-down/);
  assert.equal(labels.off.label, "Sync off");
  assert.equal(labels.not_found.label, "Not found");
  assert.equal(labels.not_found.tone, "bad");
  assert.equal(labels.failed.label, "Failed");
});
