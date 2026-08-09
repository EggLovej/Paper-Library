export type ActivityCategory =
  | "all"
  | "jobs"
  | "ingests"
  | "reports"
  | "audit";

export type ActivityStatus =
  | "all"
  | "pending"
  | "processing"
  | "completed"
  | "failed"
  | "sent"
  | "waiting"
  | "error";

export type ActivityChip = {
  label: string;
  className?: string;
};

export type ActivityEvent = {
  id: string;
  category: Exclude<ActivityCategory, "all">;
  title: string;
  subtitle: string;
  titleLinksToPaper?: boolean;
  subtitleLinksToPaper?: boolean;
  status: string;
  statusTone: "neutral" | "good" | "warn" | "bad" | "info";
  timestamp?: string | null;
  detail?: string | null;
  detailTone?: "neutral" | "bad" | "info";
  chips?: ActivityChip[];
  paperId?: string | null;
  searchableText: string;
};

export type ActivityInsightId = "open_issues" | "queue" | "failed_jobs";

export type ActivityInsightItem = {
  id: string;
  title: string;
  subtitle: string;
  status: string;
  statusTone: ActivityEvent["statusTone"];
  detail?: string | null;
  chips?: ActivityChip[];
  paperId?: string | null;
  action?: {
    label: string;
    busyLabel: string;
    kind: "resend_report_email";
  };
};

export type ActivityInsight = {
  id: ActivityInsightId;
  title: string;
  description: string;
  emptyMessage: string;
  items: ActivityInsightItem[];
};

export const CATEGORY_OPTIONS: Array<{
  value: ActivityCategory;
  label: string;
}> = [
  { value: "all", label: "Everything" },
  { value: "jobs", label: "Jobs" },
  { value: "ingests", label: "Emails" },
  { value: "reports", label: "Reports" },
  { value: "audit", label: "Audit" },
];

export const STATUS_OPTIONS: Array<{
  value: ActivityStatus;
  label: string;
}> = [
  { value: "all", label: "Any status" },
  { value: "pending", label: "Pending" },
  { value: "processing", label: "Processing" },
  { value: "completed", label: "Completed" },
  { value: "failed", label: "Failed" },
  { value: "sent", label: "Sent" },
  { value: "waiting", label: "Waiting" },
  { value: "error", label: "Error" },
];
