import { formatModelName } from "../../lib/model-names.ts";

import { auditToEvent } from "./activity-audit-events.ts";
import {
  formatShortId,
  getReportStatus,
  getStatusTone,
  matchesStatusFilter,
  neutralChipClasses,
  normalizeId,
  normalizeSearchText,
  sourceChipClasses,
} from "./activity-format.ts";
import type {
  ActivityCategory,
  ActivityChip,
  ActivityEvent,
  ActivityStatus,
} from "./activity-types.ts";
import { formatDateTime, formatLabel } from "./paper-ui.ts";
import type {
  ActivityData,
  ActivityEmailReport,
  ActivityIngestedMessage,
  ActivityJob,
  Paper,
} from "./types";

export function buildActivityEvents(activity: ActivityData, papers: Paper[]) {
  const paperById = new Map(
    papers.map((paper) => [normalizeId(paper.id), paper]),
  );

  return [
    ...activity.jobs.map(jobToEvent),
    ...activity.ingestedMessages.map(ingestToEvent),
    ...activity.emailReports.map(reportToEvent),
    ...activity.auditEvents.map((event) => auditToEvent(event, paperById)),
  ].sort(
    (left, right) =>
      new Date(right.timestamp ?? 0).getTime() -
      new Date(left.timestamp ?? 0).getTime(),
  );
}

export function filterActivityEvents(
  events: ActivityEvent[],
  {
    category,
    searchQuery,
    status,
  }: {
    category: ActivityCategory;
    searchQuery: string;
    status: ActivityStatus;
  },
) {
  const normalizedSearch = searchQuery.trim().toLowerCase();

  return events.filter((event) => {
    if (category !== "all" && event.category !== category) return false;
    if (status !== "all" && !matchesStatusFilter(event, status)) return false;
    return !normalizedSearch || event.searchableText.includes(normalizedSearch);
  });
}

function jobToEvent(job: ActivityJob): ActivityEvent {
  const title = job.paper?.title ?? `arXiv ${job.arxiv_id}`;
  const modelName = job.paper?.processing_model
    ? formatModelName(job.paper.processing_model)
    : null;
  const chips: ActivityChip[] = [
    { label: `Try ${job.attempts}`, className: neutralChipClasses() },
  ];

  if (job.run_after) {
    chips.push({
      label: `Next run ${formatDateTime(job.run_after)}`,
      className: neutralChipClasses(),
    });
  }

  if (modelName) {
    chips.push({ label: modelName, className: sourceChipClasses() });
  }

  return {
    id: `job-${job.id}`,
    category: "jobs",
    title,
    subtitle: "",
    status: formatLabel(job.status),
    statusTone: getStatusTone(job.status),
    timestamp: job.updated_at ?? job.created_at,
    detail: job.last_error,
    detailTone: job.last_error ? "bad" : undefined,
    chips,
    paperId: job.paper_id,
    titleLinksToPaper: true,
    searchableText: normalizeSearchText([
      title,
      job.arxiv_id,
      job.status,
      job.last_error,
    ]),
  };
}

function ingestToEvent(message: ActivityIngestedMessage): ActivityEvent {
  const paperCount = message.paper_urls?.length ?? 0;
  const chips: ActivityChip[] = [
    {
      label: `${paperCount} paper link${paperCount === 1 ? "" : "s"}`,
      className: neutralChipClasses(),
    },
  ];

  if (message.thread_id) {
    chips.push({
      label: `Thread ${formatShortId(message.thread_id)}`,
      className: sourceChipClasses(),
    });
  }

  return {
    id: `ingest-${message.id}`,
    category: "ingests",
    title: message.subject ?? "Scholar Inbox email",
    subtitle: message.gmail_message_id
      ? `Message ${formatShortId(message.gmail_message_id)}`
      : "Scholar Inbox webhook",
    status: formatLabel(message.status),
    statusTone: getStatusTone(message.status),
    timestamp: message.received_at ?? message.created_at,
    detail: message.error,
    detailTone: message.error ? "bad" : undefined,
    chips,
    searchableText: normalizeSearchText([
      message.subject,
      message.gmail_message_id,
      message.status,
      message.error,
      ...(message.paper_urls ?? []),
    ]),
  };
}

function reportToEvent(report: ActivityEmailReport): ActivityEvent {
  const status = getReportStatus(report);
  const chips: ActivityChip[] = [];

  if (report.processing_model) {
    chips.push({
      label: formatModelName(report.processing_model),
      className: sourceChipClasses(),
    });
  }

  return {
    id: `report-${report.id}`,
    category: "reports",
    title: report.title ?? `arXiv ${report.arxiv_id}`,
    subtitle: "Email report delivery",
    status: status.label,
    statusTone: status.tone,
    timestamp:
      report.report_email_sent_at ?? report.updated_at ?? report.created_at,
    detail: report.report_email_error,
    detailTone: report.report_email_error ? "bad" : undefined,
    chips,
    paperId: report.id,
    titleLinksToPaper: true,
    searchableText: normalizeSearchText([
      report.title,
      report.arxiv_id,
      report.processing_status,
      report.processing_model,
      report.report_email_error,
      status.label,
    ]),
  };
}
