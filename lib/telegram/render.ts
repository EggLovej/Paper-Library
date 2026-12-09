import type { InlineButton, OutgoingMessage } from "./client.ts";

// What the bot says. Everything here turns stored data into message text and
// buttons and touches nothing else, so it can be tested without Telegram.

// Telegram allows 4096 characters of text as the reader sees it, without the
// markup. This leaves a margin.
const MAX_MESSAGE_LENGTH = 3_900;
// The most likely skips one list names. The rest come with the next list.
const MAX_LISTED_SKIPS = 12;

export type CardPaper = {
  id: string;
  arxiv_id: string;
  title: string | null;
  authors: string[] | null;
  brief: unknown;
  relevance: unknown;
  relevance_label: string | null;
  relevance_score: number | null;
  verdict: string | null;
  snoozed_until: string | null;
};

// The card as it arrives, the same in plain English, or the closer look.
export type CardView = "card" | "plain" | "details";

export type CallbackAction =
  | { type: "verdict"; action: "save" | "skip" | "later" | "clear"; paperId: string }
  | { type: "view"; view: CardView; paperId: string }
  | { type: "next" }
  | { type: "skip_all"; listedAt: Date }
  | { type: "undo_skip_all"; skippedAt: Date };

const VERDICT_CODES = { s: "save", x: "skip", l: "later", u: "clear" } as const;
const VIEW_CODES = { c: "card", p: "plain", d: "details" } as const;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function codeOf<Codes extends Record<string, string>>(
  codes: Codes,
  value: Codes[keyof Codes],
) {
  return Object.keys(codes).find((code) => codes[code] === value) as string;
}

// A button carries at most 64 bytes back to the bot: one letter for what to
// do, then the paper's id or a moment in time.
export function buildCallbackData(action: CallbackAction) {
  switch (action.type) {
    case "verdict":
      return `${codeOf(VERDICT_CODES, action.action)}:${action.paperId}`;
    case "view":
      return `${codeOf(VIEW_CODES, action.view)}:${action.paperId}`;
    case "next":
      return "n";
    case "skip_all":
      return `sa:${action.listedAt.getTime()}`;
    case "undo_skip_all":
      return `ua:${action.skippedAt.getTime()}`;
  }
}

export function parseCallbackData(data: unknown): CallbackAction | null {
  if (typeof data !== "string") {
    return null;
  }

  if (data === "n") {
    return { type: "next" };
  }

  const separator = data.indexOf(":");
  const code = data.slice(0, separator);
  const value = data.slice(separator + 1);

  if (separator < 1) {
    return null;
  }

  if (code === "sa" || code === "ua") {
    const moment = /^\d{12,14}$/.test(value) ? new Date(Number(value)) : null;

    if (!moment) {
      return null;
    }

    return code === "sa"
      ? { type: "skip_all", listedAt: moment }
      : { type: "undo_skip_all", skippedAt: moment };
  }

  if (!UUID_PATTERN.test(value)) {
    return null;
  }

  if (code in VERDICT_CODES) {
    return {
      type: "verdict",
      action: VERDICT_CODES[code as keyof typeof VERDICT_CODES],
      paperId: value,
    };
  }

  if (code in VIEW_CODES) {
    return {
      type: "view",
      view: VIEW_CODES[code as keyof typeof VIEW_CODES],
      paperId: value,
    };
  }

  return null;
}

export function escapeHtml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function clip(text: string, maxLength: number) {
  const tidy = text.replace(/\s+/g, " ").trim();

  if (tidy.length <= maxLength) {
    return tidy;
  }

  // Symbols such as 𝒪 take two places. Half of one is not valid text, and
  // Telegram refuses a message that holds it.
  const cut = tidy.slice(0, maxLength - 1).replace(/[\uD800-\uDBFF]$/, "");

  return `${cut.trimEnd()}…`;
}

// The length of a message as Telegram counts it: tags do not count, and an
// escaped character counts once.
function visibleLength(html: string) {
  return html.replace(/<[^>]+>/g, "").replace(/&(?:amp|lt|gt|quot);/g, "&")
    .length;
}

function textOf(value: unknown, key: string) {
  if (value && typeof value === "object" && key in value) {
    const found = (value as Record<string, unknown>)[key];

    return typeof found === "string" && found.trim().length > 0
      ? found.trim()
      : null;
  }

  return null;
}

function listOf(value: unknown, key: string): unknown[] {
  if (value && typeof value === "object" && key in value) {
    const found = (value as Record<string, unknown>)[key];

    return Array.isArray(found) ? found : [];
  }

  return [];
}

export function getPaperUrl(baseUrl: string, arxivId: string) {
  return `${baseUrl.replace(/\/+$/, "")}/?paper=${encodeURIComponent(arxivId)}`;
}

function getPdfUrl(arxivId: string) {
  return `https://arxiv.org/pdf/${arxivId}`;
}

const LABEL_NAMES: Record<string, string> = {
  read: "Read",
  skim: "Skim",
  skip: "Likely skip",
};

function formatDay(moment: string) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "Europe/Zurich",
  }).format(new Date(moment));
}

// "Saved", "Skipped", "Later, back on 16 Dec", or nothing for a paper that
// waits for a decision.
export function describeDecision(paper: CardPaper, now: Date) {
  if (paper.verdict === "save") {
    return "Saved";
  }

  if (paper.verdict === "skip") {
    return "Skipped";
  }

  if (
    paper.snoozed_until &&
    new Date(paper.snoozed_until).getTime() > now.getTime()
  ) {
    return `Later, back on ${formatDay(paper.snoozed_until)}`;
  }

  return null;
}

function renderHeading(paper: CardPaper, now: Date) {
  const lines: string[] = [];
  const label = paper.relevance_label
    ? LABEL_NAMES[paper.relevance_label]
    : null;
  const decision = describeDecision(paper, now);
  const marks = [
    decision ? `<i>${escapeHtml(decision)}</i>` : null,
    label
      ? `${escapeHtml(label)}${paper.relevance_score ? ` · ${paper.relevance_score}/5` : ""}`
      : null,
  ].filter((mark) => mark !== null);

  if (marks.length > 0) {
    lines.push(marks.join(" · "));
  }

  lines.push(`<b>${escapeHtml(clip(paper.title ?? paper.arxiv_id, 240))}</b>`);

  const authors = paper.authors ?? [];
  const names =
    authors.length > 3
      ? `${authors.slice(0, 3).join(", ")} et al.`
      : authors.join(", ");

  lines.push(
    escapeHtml(
      [names ? clip(names, 160) : null, `arXiv ${paper.arxiv_id}`]
        .filter((part) => part !== null)
        .join(" · "),
    ),
  );

  return lines.join("\n");
}

function paragraph(title: string, text: string | null, maxLength: number) {
  return text ? `<b>${title}</b> ${escapeHtml(clip(text, maxLength))}` : null;
}

function renderCardBody(paper: CardPaper, view: "card" | "plain") {
  const { brief, relevance } = paper;

  if (view === "plain") {
    return [
      paragraph(
        "Why:",
        textOf(relevance, "reason_plain") ?? textOf(relevance, "reason"),
        500,
      ),
      paragraph(
        "In short:",
        textOf(brief, "tldr_plain") ?? textOf(brief, "tldr"),
        800,
      ),
      paragraph(
        "What it adds:",
        textOf(brief, "novelty_plain") ?? textOf(brief, "novelty"),
        700,
      ),
    ];
  }

  const [claim] = listOf(brief, "claims");
  const [caveat] = listOf(brief, "caveats");
  const evidence = textOf(claim, "evidence");
  const where = textOf(claim, "where");

  return [
    paragraph("Why:", textOf(relevance, "reason"), 500),
    paragraph("In short:", textOf(brief, "tldr"), 600),
    paragraph(
      "Evidence:",
      evidence ? `${evidence}${where ? ` (${where})` : ""}` : null,
      500,
    ),
    paragraph("Caveat:", typeof caveat === "string" ? caveat : null, 400),
  ];
}

// A section that no longer fits is left out, so a long paper loses a section
// instead of being refused by Telegram. The sections after it still get
// their chance.
function joinWithinLimit(parts: (string | null)[]) {
  let text = "";

  for (const part of parts) {
    if (!part) {
      continue;
    }

    const next = text ? `${text}\n\n${part}` : part;

    if (visibleLength(next) <= MAX_MESSAGE_LENGTH) {
      text = next;
    }
  }

  return text;
}

function renderDetailsBody(paper: CardPaper) {
  const { brief } = paper;
  const claims = listOf(brief, "claims")
    .map((claim, index) => {
      const statement = textOf(claim, "claim");
      const evidence = textOf(claim, "evidence");
      const where = textOf(claim, "where");

      if (!statement) {
        return null;
      }

      return `${index + 1}. ${escapeHtml(clip(statement, 300))}${
        evidence ? `\n    ${escapeHtml(clip(evidence, 420))}` : ""
      }${where ? ` <i>(${escapeHtml(clip(where, 80))})</i>` : ""}`;
    })
    .filter((line) => line !== null);
  const caveats = listOf(brief, "caveats")
    .filter((caveat): caveat is string => typeof caveat === "string")
    .map((caveat) => `• ${escapeHtml(clip(caveat, 320))}`);

  return [
    claims.length > 0 ? `<b>Claims and evidence</b>\n${claims.join("\n")}` : null,
    caveats.length > 0 ? `<b>Reasons for doubt</b>\n${caveats.join("\n")}` : null,
    paragraph("Method:", textOf(brief, "method"), 600),
    paragraph("Read in ten minutes:", textOf(brief, "reading_guide"), 500),
  ];
}

function button(text: string, action: CallbackAction): InlineButton {
  return { text, callback_data: buildCallbackData(action) };
}

function renderCardButtons(
  paper: CardPaper,
  view: CardView,
  baseUrl: string,
): InlineButton[][] {
  const paperId = paper.id;
  const other = (text: string, target: CardView) =>
    button(text, { type: "view", view: target, paperId });

  return [
    [
      button("Save", { type: "verdict", action: "save", paperId }),
      button("Skip", { type: "verdict", action: "skip", paperId }),
      button("Later", { type: "verdict", action: "later", paperId }),
    ],
    view === "details"
      ? [other("Back", "card"), other("Plain English", "plain")]
      : [
          other("Details", "details"),
          view === "plain"
            ? other("Technical", "card")
            : other("Plain English", "plain"),
        ],
    [
      { text: "PDF", url: getPdfUrl(paper.arxiv_id) },
      { text: "Open", url: getPaperUrl(baseUrl, paper.arxiv_id) },
    ],
  ];
}

// The whole card: what the paper is, why it matters to the owner, and the
// buttons to decide.
export function renderCard(
  paper: CardPaper,
  options: { view?: CardView; baseUrl: string; now: Date },
): OutgoingMessage {
  const view = options.view ?? "card";
  const body =
    view === "details" ? renderDetailsBody(paper) : renderCardBody(paper, view);

  return {
    text: joinWithinLimit([renderHeading(paper, options.now), ...body]),
    reply_markup: {
      inline_keyboard: renderCardButtons(paper, view, options.baseUrl),
    },
  };
}

// What is left of a card once the paper is decided: one line, a way back and
// a way on.
export function renderDecided(
  paper: CardPaper,
  options: { now: Date },
): OutgoingMessage {
  const decision = describeDecision(paper, options.now) ?? "Waiting";

  return {
    text: `<b>${escapeHtml(decision)}</b> · ${escapeHtml(clip(paper.title ?? paper.arxiv_id, 200))}`,
    reply_markup: {
      inline_keyboard: [
        [
          button("Undo", { type: "verdict", action: "clear", paperId: paper.id }),
          button("Next", { type: "next" }),
        ],
      ],
    },
  };
}

// The card for a paper that waits, and the single line for one that is
// decided. A decided paper shows its full card again only on request.
export function renderPaper(
  paper: CardPaper,
  options: { baseUrl: string; now: Date },
): OutgoingMessage {
  return describeDecision(paper, options.now)
    ? renderDecided(paper, options)
    : renderCard(paper, options);
}

// The papers Claude would skip, in one message with one button. A list names
// only as many papers as fit into a message, and says which: the caller marks
// exactly those, so the button never skips a paper the list did not show.
export function renderLikelySkips(
  papers: readonly CardPaper[],
  options: { baseUrl: string; listedAt: Date },
): { message: OutgoingMessage; listed: CardPaper[] } {
  const total = papers.length;
  const intro = (count: number) => {
    if (count < total) {
      return `<b>${count} of ${total} likely skips</b>\nClaude would skip these papers. Skip these ${count} here and send /skips for the next ones, or send /next to decide one by one.`;
    }

    return count === 1
      ? "<b>1 likely skip</b>\nClaude would skip this paper. Skip it here, or send /next to decide."
      : `<b>${count} likely skips</b>\nClaude would skip these papers. Skip them all here, or send /next to decide one by one.`;
  };
  const lines: string[] = [];

  for (const paper of papers.slice(0, MAX_LISTED_SKIPS)) {
    const reason = textOf(paper.relevance, "reason");
    const title = `<a href="${escapeHtml(getPaperUrl(options.baseUrl, paper.arxiv_id))}">${escapeHtml(clip(paper.title ?? paper.arxiv_id, 120))}</a>`;
    const line = `${lines.length + 1}. ${title}${reason ? `\n    ${escapeHtml(clip(reason, 140))}` : ""}`;
    const text = `${intro(lines.length + 1)}\n\n${[...lines, line].join("\n")}`;

    // The first paper is always named: one entry never fills a message.
    if (lines.length > 0 && visibleLength(text) > MAX_MESSAGE_LENGTH) {
      break;
    }

    lines.push(line);
  }

  const count = lines.length;
  const label =
    count < total
      ? `Skip these ${count}`
      : count === 1
        ? "Skip it"
        : `Skip all ${count}`;

  return {
    listed: papers.slice(0, count),
    message: {
      text: `${intro(count)}\n\n${lines.join("\n")}`,
      reply_markup: {
        inline_keyboard: [
          [button(label, { type: "skip_all", listedAt: options.listedAt })],
        ],
      },
    },
  };
}

export function renderSkippedAll(
  count: number,
  skippedAt: Date,
): OutgoingMessage {
  return {
    text: `<b>Skipped ${count} ${count === 1 ? "paper" : "papers"}.</b>`,
    reply_markup: {
      inline_keyboard: [
        [button("Undo", { type: "undo_skip_all", skippedAt })],
      ],
    },
  };
}

export type LibraryCounts = {
  waiting: number;
  waitingByLabel: { read: number; skim: number; skip: number };
  later: number;
  saved: number;
  skipped: number;
  beingRead: number;
};

export function renderStatus(counts: LibraryCounts): OutgoingMessage {
  const { read, skim, skip } = counts.waitingByLabel;
  const lines = [
    `<b>${counts.waiting} waiting</b> for a decision: ${read} to read, ${skim} to skim, ${skip} likely skips.`,
    `${counts.saved} saved, ${counts.skipped} skipped, ${counts.later} put off until later.`,
    counts.beingRead > 0
      ? `${counts.beingRead} ${counts.beingRead === 1 ? "paper is" : "papers are"} being read right now.`
      : null,
    "Send /next for the best waiting paper, or /skips for the likely skips.",
  ];

  return { text: lines.filter((line) => line !== null).join("\n") };
}

export const HELP_TEXT = [
  "<b>What I can do</b>",
  "/next: the best paper that waits for your decision",
  "/skips: the papers Claude would skip, in one list",
  "/status: how many papers wait, and how many you saved",
  "Send me an arXiv or Scholar Inbox link and I add the paper as saved.",
].join("\n");

export const BOT_COMMANDS = [
  { command: "next", description: "The best paper that waits for a decision" },
  { command: "skips", description: "The papers Claude would skip" },
  { command: "status", description: "How many papers wait" },
  { command: "help", description: "What this bot can do" },
] as const;
