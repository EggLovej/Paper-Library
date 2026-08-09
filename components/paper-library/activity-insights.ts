import { formatModelName } from "../../lib/model-names.ts";

import {
  formatShortId,
  getReportStatus,
  getStatusTone,
  neutralChipClasses,
  sourceChipClasses,
} from "./activity-format.ts";
import type {
  ActivityChip,
  ActivityInsight,
  ActivityInsightId,
  ActivityInsightItem,
} from "./activity-types.ts";
import { formatDateTime, formatLabel } from "./paper-ui.ts";
import type {
  ActivityData,
  ActivityEmailReport,
  ActivityIngestedMessage,
  ActivityJob,
} from "./types";

export function buildActivityInsight(
  id: ActivityInsightId,
  activity: ActivityData,
): ActivityInsight {
  if (id === "queue") {
    const queueItems = activity.jobs
      .filter((job) => job.status === "pending" || job.status === "processing")
      .sort(compareJobsByUrgency)
      .map(jobToInsightItem);

    return {
      id,
      title: "Queue",
      description:
        "Papers waiting for the runner or currently locked by a processing attempt.",
      emptyMessage: "No papers are currently waiting in the processing queue.",
      items: queueItems,
    };
  }

  if (id === "failed_jobs") {
    const failedItems = activity.jobs
      .filter((job) => job.status === "failed")
      .sort(compareJobsByUpdatedAt)
      .map(jobToInsightItem);

    return {
      id,
      title: "Failed Jobs",
      description:
        "Jobs that ended in a failed state. Open the paper, inspect the error, then retry if it should be summarized again.",
      emptyMessage: "No failed jobs in the recent activity window.",
      items: failedItems,
    };
  }

  const failedJobs = activity.jobs
    .filter((job) => job.status === "failed")
    .sort(compareJobsByUpdatedAt)
    .map(jobToInsightItem);
  const failedIngests = activity.ingestedMessages
    .filter((message) => message.status === "failed" || Boolean(message.error))
    .map(ingestToInsightItem);
  const reportIssues = activity.emailReports
    .filter(
      (report) =>
        Boolean(report.report_email_error) ||
        (report.processing_status === "completed" &&
          !report.report_email_sent_at),
    )
    .map(reportToInsightItem);

  return {
    id,
    title: "Open Issues",
    description:
      "The current debugging shortlist: failed jobs, failed Scholar Inbox ingests, email delivery errors, and completed papers whose report email has not been sent yet.",
    emptyMessage: "No open issues in the recent activity window.",
    items: [...failedJobs, ...failedIngests, ...reportIssues],
  };
}

function jobToInsightItem(job: ActivityJob): ActivityInsightItem {
  const title = job.paper?.title ?? `arXiv ${job.arxiv_id}`;
  const chips: ActivityChip[] = [
    { label: `Try ${job.attempts}`, className: neutralChipClasses() },
    { label: `arXiv ${job.arxiv_id}`, className: neutralChipClasses() },
  ];

  if (job.run_after) {
    chips.push({
      label: `Next run ${formatDateTime(job.run_after)}`,
      className: neutralChipClasses(),
    });
  }

  return {
    id: `job-insight-${job.id}`,
    title,
    subtitle: getJobInsightSubtitle(job),
    status: formatLabel(job.status),
    statusTone: getStatusTone(job.status),
    detail: job.last_error,
    chips,
    paperId: job.paper_id,
  };
}

function ingestToInsightItem(
  message: ActivityIngestedMessage,
): ActivityInsightItem {
  const paperCount = message.paper_urls?.length ?? 0;

  return {
    id: `ingest-insight-${message.id}`,
    title: message.subject ?? "Scholar Inbox email",
    subtitle: message.gmail_message_id
      ? `Message ${formatShortId(message.gmail_message_id)}`
      : "Scholar Inbox webhook",
    status: formatLabel(message.status),
    statusTone: getStatusTone(message.status),
    detail: message.error,
    chips: [
      {
        label: `${paperCount} paper link${paperCount === 1 ? "" : "s"}`,
        className: neutralChipClasses(),
      },
    ],
  };
}

function reportToInsightItem(
  report: ActivityEmailReport,
): ActivityInsightItem {
  const status = getReportStatus(report);
  const chips: ActivityChip[] = [
    { label: `arXiv ${report.arxiv_id}`, className: neutralChipClasses() },
  ];

  if (report.processing_model) {
    chips.push({
      label: formatModelName(report.processing_model),
      className: sourceChipClasses(),
    });
  }

  return {
    id: `report-insight-${report.id}`,
    title: report.title ?? `arXiv ${report.arxiv_id}`,
    subtitle: report.report_email_error
      ? "Report email failed."
      : "Summary is complete, but the report email has not been sent yet.",
    status: status.label,
    statusTone: status.tone,
    detail: report.report_email_error,
    chips,
    paperId: report.id,
    action:
      report.report_email_error || !report.report_email_sent_at
        ? {
            label: report.report_email_error ? "Resend email" : "Send email",
            busyLabel: "Sending",
            kind: "resend_report_email",
          }
        : undefined,
  };
}

function getJobInsightSubtitle(job: ActivityJob) {
  if (job.status === "processing") {
    return job.locked_at
      ? `Processing since ${formatDateTime(job.locked_at)}.`
      : "Processing lock is active.";
  }

  if (job.status === "pending") {
    return job.run_after
      ? `Ready after ${formatDateTime(job.run_after)}.`
      : "Waiting for the next queue run.";
  }

  if (job.status === "failed") {
    return "No active retry is scheduled for this job.";
  }

  return `Last updated ${formatDateTime(job.updated_at ?? job.created_at)}.`;
}

function compareJobsByUrgency(left: ActivityJob, right: ActivityJob) {
  if (left.status !== right.status) {
    return left.status === "processing" ? -1 : 1;
  }

  return (
    new Date(left.run_after ?? left.created_at ?? 0).getTime() -
    new Date(right.run_after ?? right.created_at ?? 0).getTime()
  );
}

function compareJobsByUpdatedAt(left: ActivityJob, right: ActivityJob) {
  return (
    new Date(right.updated_at ?? right.created_at ?? 0).getTime() -
    new Date(left.updated_at ?? left.created_at ?? 0).getTime()
  );
}
