import {
  missingSupabaseResponse,
  safeApiErrorResponse,
} from "@/lib/api/responses";
import { isAdminRequest, unauthorizedResponse } from "@/lib/auth/admin";
import { getMetadataString } from "@/lib/metadata";
import {
  createSupabaseServerClient,
  getSingleRelation,
} from "@/lib/supabase/server";
import type { Tables } from "@/lib/supabase/database.types";

export const runtime = "nodejs";

type AuditResourcePaper = Pick<Tables<"papers">, "id" | "arxiv_id" | "title">;
type AuditSavedProject = Pick<
  Tables<"saved_project_ideas">,
  "id" | "paper_id" | "idea_text"
> & { paper: AuditResourcePaper | null };

const INGEST_COLUMNS =
  "id, gmail_message_id, thread_id, subject, received_at, status, paper_urls, error, created_at, updated_at";

const JOB_COLUMNS = `
  id,
  paper_id,
  arxiv_id,
  status,
  attempts,
  max_attempts,
  run_after,
  locked_at,
  completed_at,
  last_error,
  created_at,
  updated_at,
  paper:papers (
    id,
    title,
    arxiv_id,
    processing_status,
    processing_model,
    report_email_sent_at,
    report_email_error
  )
`;

const REPORT_COLUMNS =
  "id, arxiv_id, title, processing_status, processing_model, report_email_sent_at, report_email_error, created_at, updated_at";

const AUDIT_COLUMNS =
  "id, action, resource_type, resource_id, metadata, ip_address, user_agent, created_at";

export async function GET(request: Request) {
  if (!isAdminRequest(request)) {
    return unauthorizedResponse();
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  const [
    ingestsResult,
    jobsResult,
    reportsResult,
    auditResult,
    queueRunResult,
  ] = await Promise.all([
    supabase
      .from("gmail_ingested_messages")
      .select(INGEST_COLUMNS)
      .order("created_at", { ascending: false })
      .limit(25),
    supabase
      .from("paper_processing_jobs")
      .select(JOB_COLUMNS)
      .order("created_at", { ascending: false })
      .limit(30),
    supabase
      .from("papers")
      .select(REPORT_COLUMNS)
      .in("processing_status", ["completed", "failed"])
      .order("updated_at", { ascending: false })
      .limit(30),
    supabase
      .from("admin_audit_events")
      .select(AUDIT_COLUMNS)
      .order("created_at", { ascending: false })
      .limit(100),
    supabase
      .from("admin_audit_events")
      .select("created_at")
      .eq("action", "processing_queue_run")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const error =
    ingestsResult.error ??
    jobsResult.error ??
    reportsResult.error ??
    auditResult.error ??
    queueRunResult.error;

  if (error) {
    return safeApiErrorResponse(error, {
      context: "load activity",
      fallbackCode: "ACTIVITY_LOAD_FAILED",
      fallbackMessage: "Activity data could not be loaded.",
    });
  }

  const ingestedMessages = ingestsResult.data ?? [];
  const jobs = jobsResult.data ?? [];
  const emailReports = reportsResult.data ?? [];
  const auditEvents = auditResult.data ?? [];
  const directAuditPaperIds = [
    ...new Set(
      auditEvents
        .filter(
          (event) => event.resource_type === "paper" && event.resource_id,
        )
        .map((event) => normalizeUuid(event.resource_id as string)),
    ),
  ];
  const savedProjectIdeaIds = [
    ...new Set(
      auditEvents
        .filter(
          (event) =>
            event.resource_type === "saved_project_idea" && event.resource_id,
        )
        .map((event) => normalizeUuid(event.resource_id as string)),
    ),
  ];
  const metadataPaperIds = [
    ...new Set(
      auditEvents
        .map((event) => getMetadataString(event.metadata, "paperId"))
        .filter((value): value is string => Boolean(value))
        .map(normalizeUuid),
    ),
  ];
  const auditPaperById = new Map<
    string,
    AuditResourcePaper
  >();
  const savedProjectById = new Map<string, AuditSavedProject>();

  if (savedProjectIdeaIds.length > 0) {
    const { data: savedProjects, error: savedProjectsError } = await supabase
      .from("saved_project_ideas")
      .select(
        `
          id,
          paper_id,
          idea_text,
          paper:papers (
            id,
            arxiv_id,
            title
          )
        `,
      )
      .in("id", savedProjectIdeaIds);

    if (savedProjectsError) {
      return safeApiErrorResponse(savedProjectsError, {
        context: "load activity saved projects",
        fallbackCode: "ACTIVITY_LOAD_FAILED",
        fallbackMessage: "Activity data could not be loaded.",
      });
    }

    for (const project of savedProjects ?? []) {
      savedProjectById.set(normalizeUuid(project.id), project);
    }
  }

  const projectPaperIds = [...savedProjectById.values()].map((project) =>
    normalizeUuid(project.paper_id),
  );
  const auditPaperIds = [
    ...new Set([...directAuditPaperIds, ...metadataPaperIds, ...projectPaperIds]),
  ];

  if (auditPaperIds.length > 0) {
    const { data: auditPapers, error: auditPapersError } = await supabase
      .from("papers")
      .select("id, arxiv_id, title")
      .in("id", auditPaperIds);

    if (auditPapersError) {
      return safeApiErrorResponse(auditPapersError, {
        context: "load activity audit papers",
        fallbackCode: "ACTIVITY_LOAD_FAILED",
        fallbackMessage: "Activity data could not be loaded.",
      });
    }

    for (const paper of auditPapers ?? []) {
      auditPaperById.set(normalizeUuid(paper.id), paper);
    }
  }

  const failedIngests = ingestedMessages.filter(
    (message) => message.status === "failed",
  ).length;
  const failedJobs = jobs.filter((job) => job.status === "failed").length;
  const emailErrors = emailReports.filter(
    (report) => report.report_email_error,
  ).length;
  const reportsWaiting = emailReports.filter(
    (report) =>
      report.processing_status === "completed" &&
      !report.report_email_sent_at &&
      !report.report_email_error,
  ).length;

  return Response.json({
    summary: {
      lastQueueRunAt: queueRunResult.data?.created_at ?? null,
      pendingJobs: jobs.filter((job) => job.status === "pending").length,
      processingJobs: jobs.filter((job) => job.status === "processing").length,
      failedJobs,
      failedIngests,
      emailErrors,
      reportsWaiting,
      openIssueCount: failedIngests + failedJobs + emailErrors + reportsWaiting,
    },
    ingestedMessages,
    jobs,
    emailReports,
    auditEvents: auditEvents.map((event) => {
      const paper =
        event.resource_type === "paper" && event.resource_id
          ? auditPaperById.get(normalizeUuid(event.resource_id))
          : null;
      const savedProject =
        event.resource_type === "saved_project_idea" && event.resource_id
          ? savedProjectById.get(normalizeUuid(event.resource_id))
          : null;
      const savedProjectPaper = getSingleRelation(savedProject?.paper);
      const metadataPaperId = getMetadataString(event.metadata, "paperId");
      const metadataPaperTitle = getMetadataString(event.metadata, "paperTitle");
      const metadataArxivId = getMetadataString(event.metadata, "arxivId");
      const metadataIdeaText = getMetadataString(event.metadata, "ideaText");
      const metadataPaper = metadataPaperId
        ? auditPaperById.get(normalizeUuid(metadataPaperId))
        : null;
      const resolvedPaper = paper ?? savedProjectPaper ?? metadataPaper ?? null;

      return {
        ...event,
        resource_label: resolvedPaper?.title ?? metadataPaperTitle ?? null,
        resource_arxiv_id: resolvedPaper?.arxiv_id ?? metadataArxivId ?? null,
        related_paper_id:
          resolvedPaper?.id ??
          metadataPaperId ??
          (event.resource_type === "paper" ? event.resource_id : null),
        project_idea_text: savedProject?.idea_text ?? metadataIdeaText ?? null,
      };
    }),
  });
}

function normalizeUuid(value: string) {
  return value.trim().toLowerCase();
}
