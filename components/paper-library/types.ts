import type { Brief } from "@/lib/analysis/schema";

export type SubmitState =
  | { status: "idle" }
  | { status: "submitting" }
  | { status: "success"; message: string }
  | { status: "error"; message: string };

export type ProcessState =
  | { status: "idle" }
  | { status: "running"; message: string }
  | { status: "success"; message: string }
  | { status: "error"; message: string };

export type PaperRelevance = {
  label: "read" | "skim" | "skip";
  score: number;
  reason: string;
  // Missing on notes from before the plain-English version existed.
  reason_plain?: string | null;
  related: Array<{ arxiv_id: string; note: string }>;
};

// A model the owner can have a paper analysed with.
export type AnalysisModelOption = {
  id: string;
  label: string;
  // Whether the key for this model's provider is set on the server.
  available: boolean;
  isDefault: boolean;
};

// A brief by a model other than the one behind the paper's primary analysis.
export type PaperAnalysis = {
  model: string;
  brief: Brief;
  updated_at?: string | null;
};

export type Paper = {
  id: string;
  arxiv_id: string;
  url: string;
  title?: string | null;
  authors?: string[] | null;
  abstract?: string | null;
  brief?: Brief | null;
  other_analyses?: PaperAnalysis[] | null;
  tags?: string[] | null;
  // Only sent to the signed-in owner.
  relevance?: PaperRelevance | null;
  relevance_label?: string | null;
  relevance_score?: number | null;
  summary_overview?: string | null;
  summary_overview_easy?: string | null;
  summary_overview_caveman?: string | null;
  summary_contributions?: string | null;
  summary_contributions_easy?: string | null;
  summary_contributions_caveman?: string | null;
  summary_prior_work_delta?: string | null;
  summary_prior_work_delta_easy?: string | null;
  summary_prior_work_delta_caveman?: string | null;
  summary_project_ideas?: string[] | null;
  rating?: string | null;
  // Set by "Later" in Telegram: the paper waits again after this moment.
  // Sent to the signed-in owner only, like the rating.
  snoozed_until?: string | null;
  processing_status?: string | null;
  processing_error?: string | null;
  processing_model?: string | null;
  report_email_sent_at?: string | null;
  report_email_error?: string | null;
  created_at?: string | null;
  source?: string | null;
  source_paper_id?: string | null;
  latest_job?: PaperProcessingJob | null;
};

export type ActivitySummary = {
  lastQueueRunAt?: string | null;
  pendingJobs: number;
  processingJobs: number;
  failedJobs: number;
  failedIngests: number;
  emailErrors: number;
  reportsWaiting: number;
  // Where new papers are announced: by email until a Telegram chat is
  // connected.
  reportChannel?: "email" | "telegram";
  openIssueCount: number;
};

export type ActivityIngestedMessage = {
  id: string;
  gmail_message_id: string;
  thread_id?: string | null;
  subject?: string | null;
  received_at?: string | null;
  status: string;
  paper_urls?: string[] | null;
  error?: string | null;
  created_at: string;
  updated_at: string;
};

export type ActivityJob = PaperProcessingJob & {
  arxiv_id: string;
  paper?: Pick<
    Paper,
    | "id"
    | "title"
    | "arxiv_id"
    | "processing_status"
    | "processing_model"
  > & {
    report_email_sent_at?: string | null;
    report_email_error?: string | null;
  } | null;
};

export type ActivityEmailReport = Pick<
  Paper,
  "id" | "arxiv_id" | "title" | "processing_status" | "processing_model"
> & {
  report_email_sent_at?: string | null;
  report_email_error?: string | null;
  telegram_sent_at?: string | null;
  created_at: string;
  updated_at?: string | null;
};

export type ActivityAuditEvent = {
  id: string;
  action: string;
  resource_type?: string | null;
  resource_id?: string | null;
  resource_label?: string | null;
  resource_arxiv_id?: string | null;
  related_paper_id?: string | null;
  project_idea_text?: string | null;
  metadata?: Record<string, unknown> | null;
  ip_address?: string | null;
  user_agent?: string | null;
  created_at: string;
};

export type ActivityData = {
  summary: ActivitySummary;
  ingestedMessages: ActivityIngestedMessage[];
  jobs: ActivityJob[];
  emailReports: ActivityEmailReport[];
  auditEvents: ActivityAuditEvent[];
};

export type ActivityState =
  | { status: "idle"; activity: null; message?: string }
  | { status: "loading"; activity: ActivityData | null; message?: string }
  | { status: "ready"; activity: ActivityData; message?: string }
  | { status: "error"; activity: ActivityData | null; message: string };

export type SavedProjectIdea = {
  id: string;
  paper_id: string;
  idea_text: string;
  status: string;
  notes?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  paper?: Pick<
    Paper,
    | "id"
    | "arxiv_id"
    | "url"
    | "title"
    | "authors"
    | "rating"
    | "processing_status"
    | "created_at"
  > | null;
};

export type PaperProcessingJob = {
  id: string;
  paper_id: string;
  kind?: string | null;
  // The model the job reads with; empty means the default one.
  model?: string | null;
  status: string;
  attempts: number;
  run_after?: string | null;
  locked_at?: string | null;
  completed_at?: string | null;
  last_error?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
};

// The models come with the papers, and only for the signed-in owner.
type PapersData = { papers: Paper[]; models?: AnalysisModelOption[] };

export type PapersState =
  | ({ status: "loading"; message?: string } & PapersData)
  | ({ status: "ready"; message?: string } & PapersData)
  | ({ status: "error"; message: string } & PapersData);

export type ComplexityMode = "normal" | "easy" | "caveman";
export type DirectoryItem = {
  name: string;
  count: number;
  averageScore: number;
  score: number;
  signalScore: number;
};
export type DirectoryLayout = "grid" | "list";
export type DirectorySort = "score" | "count" | "name";
export type PaperCounts = {
  all: number;
  inbox: number;
  active: number;
  failed: number;
  readingStack: number;
  tossPile: number;
  authors: number;
  models: number;
  projects: number;
  activity: number;
};
export type ViewMode =
  | "inbox"
  | "all"
  | "active"
  | "failed"
  | "reading_stack"
  | "toss_pile"
  | "authors"
  | "models"
  | "projects"
  | "activity";
export type RatingFilter = "any" | "unrated" | string;
