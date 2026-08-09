import { formatModelName } from "../../lib/model-names.ts";
import {
  getMetadataBoolean,
  getMetadataNumber,
  getMetadataString,
} from "../../lib/metadata.ts";
import {
  isPaperRating,
  PAPER_RATING_LABELS,
} from "../../lib/paper-ratings.ts";

import {
  formatShortId,
  neutralChipClasses,
  normalizeId,
  normalizeSearchText,
  ratingChipClasses,
  sourceChipClasses,
} from "./activity-format.ts";
import type { ActivityChip, ActivityEvent } from "./activity-types.ts";
import { formatDateTime, formatLabel } from "./paper-ui.ts";
import type { ActivityAuditEvent, Paper } from "./types";

export function auditToEvent(
  event: ActivityAuditEvent,
  paperById: Map<string, Paper>,
): ActivityEvent {
  const resolvedEvent = resolveAuditPaperFields(event, paperById);
  const title = getAuditTitle(resolvedEvent);
  const subtitle = getAuditSubtitle(resolvedEvent);
  const detail = getAuditDetail(resolvedEvent);
  const chips = getAuditChips(resolvedEvent);
  const paperId =
    resolvedEvent.related_paper_id ??
    getMetadataString(resolvedEvent.metadata, "paperId");

  return {
    id: `audit-${resolvedEvent.id}`,
    category: "audit",
    title,
    subtitle,
    status: "Recorded",
    statusTone: "neutral",
    timestamp: resolvedEvent.created_at,
    detail,
    detailTone: getAuditDetailTone(resolvedEvent),
    chips,
    paperId,
    subtitleLinksToPaper: Boolean(paperId && subtitle),
    searchableText: normalizeSearchText([
      resolvedEvent.action,
      resolvedEvent.resource_type,
      resolvedEvent.resource_id,
      resolvedEvent.resource_label,
      resolvedEvent.resource_arxiv_id,
      resolvedEvent.project_idea_text,
      resolvedEvent.related_paper_id,
      resolvedEvent.ip_address,
      resolvedEvent.user_agent,
      detail,
    ]),
  };
}

function resolveAuditPaperFields(
  event: ActivityAuditEvent,
  paperById: Map<string, Paper>,
) {
  if (event.resource_label && event.resource_arxiv_id) {
    return event;
  }

  const candidatePaperIds = [
    event.related_paper_id,
    event.resource_type === "paper" ? event.resource_id : null,
    getMetadataString(event.metadata, "paperId"),
  ].filter((value): value is string => Boolean(value));
  const paper = candidatePaperIds
    .map((id) => paperById.get(normalizeId(id)))
    .find((value): value is Paper => Boolean(value));

  if (!paper) {
    return event;
  }

  return {
    ...event,
    related_paper_id: event.related_paper_id ?? paper.id,
    resource_label: event.resource_label ?? paper.title ?? null,
    resource_arxiv_id: event.resource_arxiv_id ?? paper.arxiv_id,
  };
}

function getAuditTitle(event: ActivityAuditEvent) {
  const titles: Record<string, string> = {
    gmail_ingest_received: "Gmail ingest received",
    gmail_ingest_completed: "Gmail ingest completed",
    gmail_ingest_failed: "Gmail ingest failed",
    paper_submission_rejected: "Paper submission rejected",
    paper_accepted_for_processing: "Paper queued",
    paper_already_exists: "Paper already exists",
    paper_processing_job_claimed: "Job claimed",
    paper_processing_job_completed: "Job completed",
    paper_processing_job_retry_scheduled: "Retry scheduled",
    paper_processing_job_failed: "Job failed",
    paper_processing_job_lease_lost: "Job lease lost",
    paper_report_email_sent: "Report email sent",
    paper_report_email_skipped: "Report email skipped",
    paper_report_email_failed: "Report email failed",
    paper_rating_updated: "Paper verdict updated",
    project_idea_saved: "Project idea saved",
    project_idea_deleted: "Project idea removed",
  };

  return titles[event.action] ?? formatLabel(event.action);
}

function getAuditSubtitle(event: ActivityAuditEvent) {
  if (isLoginEvent(event.action)) {
    return getRequestEnvironmentLabel(getAuditIp(event));
  }

  if (event.resource_type === "paper") return getAuditPaperLabel(event);

  if (event.resource_type === "gmail_message") {
    return (
      getMetadataString(event.metadata, "subject") ??
      getMetadataString(event.metadata, "messageId") ??
      "Scholar Inbox email"
    );
  }

  if (event.resource_type === "paper_processing_job") {
    const arxivId = getMetadataString(event.metadata, "arxivId");
    return arxivId ? `arXiv ${arxivId}` : "Paper processing job";
  }

  if (event.resource_type === "saved_project_idea") {
    return getAuditProjectLabel(event);
  }

  return [
    event.resource_type ? formatLabel(event.resource_type) : null,
    event.resource_id,
  ]
    .filter(Boolean)
    .join(" · ");
}

function getAuditDetail(event: ActivityAuditEvent) {
  if (isLoginEvent(event.action) || event.action === "paper_rating_updated") {
    return null;
  }

  if (
    [
      "processing_queue_run",
      "paper_retry_queued",
      "paper_reprocess_queued",
      "gmail_ingest_received",
      "gmail_ingest_completed",
      "paper_accepted_for_processing",
      "paper_already_exists",
      "paper_processing_job_claimed",
      "paper_processing_job_completed",
      "paper_report_email_sent",
      "paper_report_email_skipped",
    ].includes(event.action)
  ) {
    return null;
  }

  if (
    [
      "gmail_ingest_failed",
      "paper_processing_job_retry_scheduled",
      "paper_processing_job_failed",
      "paper_processing_job_lease_lost",
      "paper_report_email_failed",
    ].includes(event.action)
  ) {
    return getMetadataString(event.metadata, "error");
  }

  if (
    event.action === "project_idea_saved" ||
    event.action === "project_idea_deleted"
  ) {
    return event.project_idea_text ?? null;
  }

  return formatAuditMetadata(event.metadata);
}

function getAuditPaperLabel(event: ActivityAuditEvent) {
  if (event.resource_label) return event.resource_label;
  if (event.resource_arxiv_id) return `arXiv ${event.resource_arxiv_id}`;
  return event.resource_id
    ? `Paper ${formatShortId(event.resource_id)}`
    : "Paper not resolved";
}

function getAuditProjectLabel(event: ActivityAuditEvent) {
  const paperLabel = getAuditPaperLabel({
    ...event,
    resource_id:
      event.related_paper_id ?? getMetadataString(event.metadata, "paperId"),
  });
  return `Source paper: ${paperLabel}`;
}

function getAuditChips(event: ActivityAuditEvent): ActivityChip[] {
  if (isLoginEvent(event.action)) {
    const ip = getAuditIp(event);
    return ip ? [{ label: `IP ${ip}`, className: sourceChipClasses() }] : [];
  }

  if (event.action === "paper_rating_updated") {
    const rating = getMetadataString(event.metadata, "rating");
    const source = getMetadataString(event.metadata, "source");
    return [
      {
        label: rating ? formatRatingLabel(rating) : "Verdict cleared",
        className: ratingChipClasses(rating),
      },
      {
        label: source === "email_link" ? "Source: email link" : "Source: app",
        className: sourceChipClasses(),
      },
    ];
  }

  if (event.action === "processing_queue_run") {
    const chips = sourceChips(event);
    const mode = getMetadataString(event.metadata, "mode");
    const processed = getMetadataNumber(event.metadata, "processed");
    if (mode) {
      chips.push({
        label: `Mode: ${formatLabel(mode)}`,
        className: sourceChipClasses(),
      });
    }
    if (typeof processed === "number") {
      chips.push({
        label: `Processed: ${processed}`,
        className: neutralChipClasses(),
      });
    }
    return chips;
  }

  if (event.action.startsWith("gmail_ingest_")) {
    const chips = sourceChips(event);
    const counts = [
      ["paperUrlsFound", "link"],
      ["papersQueued", "queued"],
      ["papersProcessed", "processed"],
    ] as const;
    for (const [key, label] of counts) {
      const value = getMetadataNumber(event.metadata, key);
      if (typeof value === "number") {
        chips.push({
          label:
            label === "link"
              ? `${value} link${value === 1 ? "" : "s"}`
              : `${value} ${label}`,
          className: neutralChipClasses(),
        });
      }
    }
    return chips;
  }

  if (
    [
      "paper_accepted_for_processing",
      "paper_already_exists",
      "paper_submission_rejected",
    ].includes(event.action)
  ) {
    const chips = sourceChips(event);
    const jobId = getMetadataString(event.metadata, "jobId");
    const processingStatus = getMetadataString(
      event.metadata,
      "processingStatus",
    );
    const queuedExisting = getMetadataBoolean(event.metadata, "queuedExisting");
    if (jobId) addIdChip(chips, "Job", jobId);
    if (processingStatus) {
      chips.push({
        label: formatLabel(processingStatus),
        className: neutralChipClasses(),
      });
    }
    if (typeof queuedExisting === "boolean") {
      chips.push({
        label: queuedExisting ? "Queued again" : "Already tracked",
        className: neutralChipClasses(),
      });
    }
    return chips;
  }

  if (event.action.startsWith("paper_processing_job_")) {
    const chips = sourceChips(event);
    const attempt = getMetadataNumber(event.metadata, "attempt");
    const maxAttempts = getMetadataNumber(event.metadata, "maxAttempts");
    const nextRunAfter = getMetadataString(event.metadata, "nextRunAfter");
    if (typeof attempt === "number") {
      chips.push({
        label:
          typeof maxAttempts === "number"
            ? `Try ${attempt} of ${maxAttempts}`
            : `Try ${attempt}`,
        className: neutralChipClasses(),
      });
    }
    if (nextRunAfter) {
      chips.push({
        label: `Next run ${formatDateTime(nextRunAfter)}`,
        className: neutralChipClasses(),
      });
    }
    return chips;
  }

  if (event.action.startsWith("paper_report_email_")) {
    const chips = sourceChips(event);
    const model = getMetadataString(event.metadata, "model");
    const emailId = getMetadataString(event.metadata, "emailId");
    const reason = getMetadataString(event.metadata, "reason");
    if (model) {
      chips.push({
        label: formatModelName(model),
        className: neutralChipClasses(),
      });
    }
    if (emailId) addIdChip(chips, "Email", emailId);
    if (reason) {
      chips.push({
        label: formatLabel(reason),
        className: neutralChipClasses(),
      });
    }
    return chips;
  }

  if (
    event.action === "paper_retry_queued" ||
    event.action === "paper_reprocess_queued"
  ) {
    const chips = sourceChips(event);
    const jobId = getMetadataString(event.metadata, "jobId");
    if (jobId) addIdChip(chips, "Job", jobId);
    return chips;
  }

  if (
    event.action === "project_idea_saved" ||
    event.action === "project_idea_deleted"
  ) {
    const saved = event.action === "project_idea_saved";
    return [
      {
        label: saved ? "Saved idea" : "Removed idea",
        className: saved
          ? "bg-teal-50 text-teal-800 ring-teal-200 dark:bg-teal-950 dark:text-teal-200 dark:ring-teal-900"
          : "bg-zinc-100 text-zinc-700 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-200 dark:ring-zinc-700",
      },
    ];
  }

  return [];
}

function sourceChips(event: ActivityAuditEvent): ActivityChip[] {
  const source = getMetadataString(event.metadata, "source");
  return source
    ? [
        {
          label: formatSourceChipLabel(source),
          className: sourceChipClasses(),
        },
      ]
    : [];
}

function addIdChip(chips: ActivityChip[], label: string, value: string) {
  chips.push({
    label: `${label} ${formatShortId(value)}`,
    className: neutralChipClasses(),
  });
}

function getAuditDetailTone(
  event: ActivityAuditEvent,
): ActivityEvent["detailTone"] {
  return [
    "admin_login_failed",
    "admin_login_rate_limited",
    "gmail_ingest_failed",
    "paper_report_email_failed",
  ].includes(event.action)
    ? "bad"
    : "neutral";
}

function isLoginEvent(action: string) {
  return [
    "admin_login_failed",
    "admin_login_succeeded",
    "admin_login_rate_limited",
  ].includes(action);
}

function getAuditIp(event: ActivityAuditEvent) {
  return event.ip_address ?? getMetadataString(event.metadata, "identifier");
}

function getRequestEnvironmentLabel(ip?: string | null) {
  if (!ip) return "Unknown environment";
  if (
    ip === "::1" ||
    ip === "127.0.0.1" ||
    ip === "localhost" ||
    ip.startsWith("192.168.") ||
    ip.startsWith("10.")
  ) {
    return "Local dev";
  }
  return "Production";
}

function formatSourceChipLabel(value: string) {
  if (value === "gmail_app_script") return "Source: Gmail app script";
  if (value === "queue_runner") return "Source: queue runner";
  if (value === "email_link") return "Source: email link";
  return `Source: ${formatLabel(value)}`;
}

function formatRatingLabel(value: string) {
  return isPaperRating(value) ? PAPER_RATING_LABELS[value] : formatLabel(value);
}

function formatAuditMetadata(
  metadata: Record<string, unknown> | null | undefined,
) {
  if (!metadata || Object.keys(metadata).length === 0) return null;
  return Object.entries(metadata)
    .map(
      ([key, value]) =>
        `${formatMetadataKey(key)}: ${formatMetadataValue(value)}`,
    )
    .join(" · ");
}

function formatMetadataKey(key: string) {
  return key
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function formatMetadataValue(value: unknown) {
  if (value === null || value === undefined) return "None";
  if (typeof value === "string") {
    return isPaperRating(value) ? PAPER_RATING_LABELS[value] : formatLabel(value);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}
