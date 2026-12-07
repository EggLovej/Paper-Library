import { BriefSchema, type Brief } from "@/lib/analysis/schema";
import { formatModelName } from "@/lib/model-names";
import {
  PAPER_RATING_LABELS,
  PAPER_RATINGS,
  type PaperRating,
} from "@/lib/paper-ratings";
import {
  ExternalRequestError,
  toExternalRequestError,
} from "@/lib/external-request";
import { signRatingAction } from "@/lib/rating-action-tokens";

const RESEND_TIMEOUT_MS = 15_000;

type PaperReportEmail = {
  paperId: string;
  arxivId: string;
  pdfUrl: string;
  title: string | null;
  authors: string[];
  abstract: string | null;
  model: string;
  // A paper read into a brief is reported from the brief; older papers only
  // have the three-paragraph summary.
  content:
    | {
        kind: "brief";
        brief: Brief;
        relevance: { label: string; reason: string } | null;
      }
    | {
        kind: "summary";
        overview: string;
        contributions: string;
        priorWorkDelta: string;
        projectIdeas: string[];
      };
};

// The stored columns a report is built from.
export const REPORT_PAPER_COLUMNS =
  "id, arxiv_id, title, authors, abstract, brief, relevance, relevance_label, summary_overview, summary_contributions, summary_prior_work_delta, summary_project_ideas, processing_model";

type ReportablePaper = {
  id: string;
  arxiv_id: string;
  title: string | null;
  authors: string[] | null;
  abstract: string | null;
  brief: unknown;
  relevance: unknown;
  relevance_label: string | null;
  summary_overview: string | null;
  summary_contributions: string | null;
  summary_prior_work_delta: string | null;
  summary_project_ideas: string[] | null;
  processing_model: string | null;
};

function getRelevanceNote(label: string | null, relevance: unknown) {
  if (!label || !relevance || typeof relevance !== "object") {
    return null;
  }

  const reason = "reason" in relevance ? relevance.reason : null;

  return typeof reason === "string" ? { label, reason } : null;
}

// Turns a stored paper into a report, or null when the paper has neither a
// brief nor a complete older summary to report.
export function buildPaperReport(
  paper: ReportablePaper,
): PaperReportEmail | null {
  if (!paper.processing_model) {
    return null;
  }

  const parsedBrief = BriefSchema.safeParse(paper.brief);
  let content: PaperReportEmail["content"];

  if (parsedBrief.success) {
    content = {
      kind: "brief",
      brief: parsedBrief.data,
      relevance: getRelevanceNote(paper.relevance_label, paper.relevance),
    };
  } else if (
    paper.summary_overview &&
    paper.summary_contributions &&
    paper.summary_prior_work_delta
  ) {
    content = {
      kind: "summary",
      overview: paper.summary_overview,
      contributions: paper.summary_contributions,
      priorWorkDelta: paper.summary_prior_work_delta,
      projectIdeas: paper.summary_project_ideas ?? [],
    };
  } else {
    return null;
  }

  return {
    paperId: paper.id,
    arxivId: paper.arxiv_id,
    pdfUrl: `https://arxiv.org/pdf/${paper.arxiv_id}`,
    title: paper.title,
    authors: paper.authors ?? [],
    abstract: paper.abstract,
    model: formatModelName(paper.processing_model),
    content,
  };
}

const RELEVANCE_HEADINGS: Record<string, string> = {
  read: "Worth reading",
  skim: "Worth a skim",
  skip: "Probably a skip",
};

type ResendResponse = {
  id?: string;
  message?: string;
  name?: string;
};

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function getAppBaseUrl() {
  const configuredUrl =
    process.env.APP_BASE_URL ?? process.env.NEXT_PUBLIC_APP_URL;

  if (configuredUrl) {
    return configuredUrl.replace(/\/$/, "");
  }

  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }

  return "http://localhost:3000";
}

function getReportEmailConfig() {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.REPORT_EMAIL_FROM;
  const to = process.env.REPORT_EMAIL_TO;

  if (!apiKey || !from || !to) {
    return null;
  }

  return {
    apiKey,
    from,
    to: to
      .split(",")
      .map((address) => address.trim())
      .filter(Boolean),
  };
}

function getRatingUrl(paperId: string, rating: PaperRating) {
  const params = new URLSearchParams({
    rating,
    token: signRatingAction(paperId, rating),
  });

  return `${getAppBaseUrl()}/api/papers/${paperId}/rate?${params.toString()}`;
}

function buttonHtml(label: string, href: string, variant: "primary" | "soft") {
  const background = variant === "primary" ? "#0f766e" : "#f4f4f5";
  const color = variant === "primary" ? "#ffffff" : "#18181b";
  const border = variant === "primary" ? "#0f766e" : "#d4d4d8";

  return `<a href="${escapeHtml(href)}" style="display:inline-block;margin:0 8px 8px 0;padding:10px 14px;border-radius:6px;border:1px solid ${border};background:${background};color:${color};font-family:Arial,sans-serif;font-size:14px;font-weight:600;text-decoration:none;">${escapeHtml(label)}</a>`;
}

function sectionHtml(label: string, value: string | null | undefined) {
  return `
    <h2 style="margin:24px 0 8px;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:#71717a;">${escapeHtml(label)}</h2>
    <p style="margin:0;font-size:15px;line-height:1.65;color:#3f3f46;">${escapeHtml(value || "Pending")}</p>
  `;
}

function getSubject(report: PaperReportEmail) {
  return `Paper summary: ${report.title ?? `arXiv ${report.arxivId}`}`;
}

const HEADING_STYLE =
  "margin:24px 0 8px;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:#71717a;";
const TEXT_STYLE = "margin:0;font-size:15px;line-height:1.65;color:#3f3f46;";

function listHtml(items: string[]) {
  return `<ul style="margin:0;padding-left:20px;color:#3f3f46;font-size:15px;line-height:1.65;">${items
    .map((item) => `<li style="margin:0 0 6px;">${item}</li>`)
    .join("")}</ul>`;
}

function briefHtml(
  brief: Brief,
  relevance: { label: string; reason: string } | null,
) {
  const relevanceBox = relevance
    ? `<div style="margin:0 0 20px;padding:14px 16px;border-radius:8px;background:#fefce8;border:1px solid #fde68a;">
          <p style="margin:0 0 4px;font-size:13px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#854d0e;">${escapeHtml(RELEVANCE_HEADINGS[relevance.label] ?? relevance.label)}</p>
          <p style="margin:0;font-size:15px;line-height:1.6;color:#422006;">${escapeHtml(relevance.reason)}</p>
        </div>`
    : "";
  const claims = brief.claims.map(
    (claim) =>
      `<strong style="color:#18181b;">${escapeHtml(claim.claim)}</strong><br>${escapeHtml(claim.evidence)} <span style="color:#71717a;">(${escapeHtml(claim.where)})</span>`,
  );
  const links = brief.links.map(
    (link) =>
      `${escapeHtml(link.kind)}: <a href="${escapeHtml(link.url)}" style="color:#0f766e;">${escapeHtml(link.url)}</a>`,
  );

  return `
    ${relevanceBox}
    <p style="margin:0;font-size:17px;line-height:1.6;color:#18181b;">${escapeHtml(brief.tldr)}</p>
    ${claims.length ? `<h2 style="${HEADING_STYLE}">What it claims</h2>${listHtml(claims)}` : ""}
    ${sectionHtml("How it works", brief.method)}
    ${brief.caveats.length ? `<h2 style="${HEADING_STYLE}">Reasons for doubt</h2>${listHtml(brief.caveats.map(escapeHtml))}` : ""}
    ${sectionHtml("What is new", brief.novelty)}
    ${sectionHtml("If you have ten minutes", brief.reading_guide)}
    ${links.length ? `<h2 style="${HEADING_STYLE}">Links</h2>${listHtml(links)}` : ""}
    ${brief.tags.length ? `<p style="margin:20px 0 0;font-size:13px;color:#71717a;">${escapeHtml(brief.tags.join(" · "))}</p>` : ""}
  `;
}

function summaryHtml(
  summary: Extract<PaperReportEmail["content"], { kind: "summary" }>,
) {
  const projectIdeas = summary.projectIdeas.length
    ? `<ol style="margin:8px 0 0;padding-left:20px;color:#3f3f46;font-size:15px;line-height:1.65;">${summary.projectIdeas
        .map((idea) => `<li>${escapeHtml(idea)}</li>`)
        .join("")}</ol>`
    : `<p style="${TEXT_STYLE}">Pending</p>`;

  return `
    ${sectionHtml("Overview", summary.overview)}
    ${sectionHtml("Main Contributions", summary.contributions)}
    ${sectionHtml("Difference From Prior Work", summary.priorWorkDelta)}

    <h2 style="${HEADING_STYLE}">Project Ideas</h2>
    ${projectIdeas}
  `;
}

function getHtml(report: PaperReportEmail) {
  const title = report.title ?? `arXiv ${report.arxivId}`;
  const buttons = PAPER_RATINGS.map((rating, index) =>
    buttonHtml(
      PAPER_RATING_LABELS[rating],
      getRatingUrl(report.paperId, rating),
      index === 0 ? "primary" : "soft",
    ),
  ).join("");

  return `
    <div style="background:#f4f4f5;padding:24px;">
      <main style="max-width:720px;margin:0 auto;border:1px solid #e4e4e7;border-radius:8px;background:#ffffff;padding:28px;font-family:Arial,sans-serif;color:#18181b;">
        <p style="margin:0 0 8px;font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#0f766e;">ArXiv Sieve</p>
        <h1 style="margin:0 0 12px;font-size:26px;line-height:1.25;color:#18181b;">${escapeHtml(title)}</h1>
        <p style="margin:0 0 16px;font-size:14px;line-height:1.55;color:#52525b;">${escapeHtml(report.authors.length ? report.authors.join(", ") : "Authors pending")}</p>
        <p style="margin:0 0 20px;font-size:13px;color:#71717a;">arXiv ${escapeHtml(report.arxivId)} · ${escapeHtml(report.model)}</p>

        <div style="margin:20px 0 24px;">
          ${buttonHtml("Open PDF", report.pdfUrl, "soft")}
        </div>

        <div style="margin:0 0 24px;padding:16px;border-radius:8px;background:#f0fdfa;border:1px solid #ccfbf1;">
          <p style="margin:0 0 12px;font-size:14px;font-weight:700;color:#115e59;">Verdict</p>
          ${buttons}
        </div>

        ${
          report.content.kind === "brief"
            ? briefHtml(report.content.brief, report.content.relevance)
            : summaryHtml(report.content)
        }

        ${sectionHtml("Abstract", report.abstract)}
      </main>
    </div>
  `;
}

function briefText(
  brief: Brief,
  relevance: { label: string; reason: string } | null,
) {
  return [
    ...(relevance
      ? [
          `${RELEVANCE_HEADINGS[relevance.label] ?? relevance.label}: ${relevance.reason}`,
          "",
        ]
      : []),
    brief.tldr,
    "",
    "What it claims",
    ...brief.claims.map(
      (claim) => `- ${claim.claim} ${claim.evidence} (${claim.where})`,
    ),
    "",
    "How it works",
    brief.method,
    "",
    "Reasons for doubt",
    ...brief.caveats.map((caveat) => `- ${caveat}`),
    "",
    "What is new",
    brief.novelty,
    "",
    "If you have ten minutes",
    brief.reading_guide,
    ...(brief.links.length
      ? ["", "Links", ...brief.links.map((link) => `- ${link.kind}: ${link.url}`)]
      : []),
  ];
}

function summaryText(
  summary: Extract<PaperReportEmail["content"], { kind: "summary" }>,
) {
  return [
    "Overview",
    summary.overview,
    "",
    "Main Contributions",
    summary.contributions,
    "",
    "Difference From Prior Work",
    summary.priorWorkDelta,
    "",
    "Project Ideas",
    ...(summary.projectIdeas.length
      ? summary.projectIdeas.map((idea) => `- ${idea}`)
      : ["Pending"]),
  ];
}

function getText(report: PaperReportEmail) {
  const title = report.title ?? `arXiv ${report.arxivId}`;
  const ratingLinks = PAPER_RATINGS.map(
    (rating) =>
      `${PAPER_RATING_LABELS[rating]}: ${getRatingUrl(report.paperId, rating)}`,
  ).join("\n");

  return [
    title,
    report.authors.length ? report.authors.join(", ") : "Authors pending",
    `arXiv ${report.arxivId}`,
    `Model: ${report.model}`,
    `PDF: ${report.pdfUrl}`,
    "",
    "Verdict:",
    ratingLinks,
    "",
    ...(report.content.kind === "brief"
      ? briefText(report.content.brief, report.content.relevance)
      : summaryText(report.content)),
    "",
    "Abstract",
    report.abstract ?? "Pending",
  ].join("\n");
}

export async function sendPaperReportEmail(report: PaperReportEmail) {
  const config = getReportEmailConfig();

  if (!config) {
    return { status: "skipped" as const };
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: config.from,
      to: config.to,
      subject: getSubject(report),
      html: getHtml(report),
      text: getText(report),
    }),
    signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
  }).catch((error: unknown) => {
    throw toExternalRequestError("resend", error);
  });

  const result = (await response.json().catch(() => ({}))) as ResendResponse;

  if (!response.ok) {
    // Resend's own wording says what to fix (an unverified sender, a bad
    // key); the status says whether trying again can help.
    const retryable =
      response.status === 408 ||
      response.status === 429 ||
      response.status >= 500;

    throw new ExternalRequestError({
      service: "resend",
      code: retryable ? "UPSTREAM_SERVER_ERROR" : "UPSTREAM_CLIENT_ERROR",
      message:
        result.message ??
        result.name ??
        `Resend email request failed with ${response.status}.`,
      retryable,
      status: response.status,
    });
  }

  return { status: "sent" as const, id: result.id };
}
