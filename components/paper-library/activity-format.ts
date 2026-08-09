import { isPaperRating } from "../../lib/paper-ratings.ts";

import { formatLabel, getRatingClasses } from "./paper-ui.ts";
import type { ActivityEmailReport } from "./types";
import type { ActivityEvent, ActivityStatus } from "./activity-types.ts";

export function neutralChipClasses() {
  return "bg-[var(--desk-surface-2)] text-[var(--desk-muted)] ring-[var(--desk-border)]";
}

export function sourceChipClasses() {
  return "bg-zinc-950 text-white ring-zinc-950 dark:bg-zinc-950 dark:text-white dark:ring-zinc-700";
}

export function ratingChipClasses(value?: string | null) {
  return isPaperRating(value) ? getRatingClasses(value) : neutralChipClasses();
}

export function detailClasses(tone: ActivityEvent["detailTone"]) {
  switch (tone) {
    case "bad":
      return "bg-red-50 text-red-800 ring-1 ring-inset ring-red-200 dark:bg-red-950 dark:text-red-200 dark:ring-red-900";
    case "info":
      return "bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200 dark:bg-sky-950 dark:text-sky-200 dark:ring-sky-900";
    default:
      return "bg-[var(--desk-surface-2)] text-[var(--desk-ink)]";
  }
}

export function formatShortId(value: string) {
  return value.length > 12 ? `${value.slice(0, 8)}...` : value;
}

export function getReportStatus(report: ActivityEmailReport): {
  label: string;
  tone: ActivityEvent["statusTone"];
} {
  if (report.report_email_error) {
    return { label: "Email error", tone: "bad" };
  }

  if (report.report_email_sent_at) {
    return { label: "Email sent", tone: "good" };
  }

  if (report.processing_status === "completed") {
    return { label: "Waiting", tone: "warn" };
  }

  return { label: formatLabel(report.processing_status), tone: "neutral" };
}

export function getStatusTone(status: string): ActivityEvent["statusTone"] {
  if (status === "completed") return "good";
  if (status === "failed") return "bad";
  if (status === "pending") return "warn";
  if (status === "processing") return "info";
  return "neutral";
}

export function matchesStatusFilter(
  event: ActivityEvent,
  status: ActivityStatus,
) {
  if (status === "error") return event.statusTone === "bad";
  if (status === "sent") return event.status.toLowerCase().includes("sent");
  if (status === "waiting") {
    return event.status.toLowerCase().includes("waiting");
  }
  return event.status.toLowerCase().includes(status);
}

export function normalizeSearchText(
  values: Array<string | null | undefined>,
) {
  return values.filter(Boolean).join(" ").toLowerCase();
}

export function normalizeId(value: string) {
  return value.trim().toLowerCase();
}

export function toneText(tone: string) {
  switch (tone) {
    case "good":
      return "text-teal-700 dark:text-teal-300";
    case "bad":
      return "text-red-700 dark:text-red-300";
    case "warn":
      return "text-amber-700 dark:text-amber-300";
    case "info":
      return "text-sky-700 dark:text-sky-300";
    default:
      return "text-[var(--desk-ink)]";
  }
}

export function statusClasses(tone: ActivityEvent["statusTone"]) {
  switch (tone) {
    case "good":
      return "bg-teal-50 text-teal-800 ring-teal-200 dark:bg-teal-950 dark:text-teal-200 dark:ring-teal-900";
    case "bad":
      return "bg-red-50 text-red-700 ring-red-200 dark:bg-red-950 dark:text-red-200 dark:ring-red-900";
    case "warn":
      return "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950 dark:text-amber-200 dark:ring-amber-900";
    case "info":
      return "bg-sky-50 text-sky-800 ring-sky-200 dark:bg-sky-950 dark:text-sky-200 dark:ring-sky-900";
    default:
      return "bg-[var(--desk-surface-2)] text-[var(--desk-muted)] ring-[var(--desk-border)]";
  }
}

export function formatRelativeAge(value: string, nowMs = Date.now()) {
  const diffMs = nowMs - new Date(value).getTime();
  const diffMinutes = Math.max(Math.floor(diffMs / 60_000), 0);

  if (diffMinutes < 1) return "Now";
  if (diffMinutes < 60) return `${diffMinutes}m ago`;

  const diffHours = Math.floor(diffMinutes / 60);

  if (diffHours < 48) return `${diffHours}h ago`;
  return `${Math.floor(diffHours / 24)}d ago`;
}
