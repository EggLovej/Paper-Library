import assert from "node:assert/strict";
import test from "node:test";

import {
  buildActivityEvents,
  filterActivityEvents,
} from "../components/paper-library/activity-events.ts";
import { buildActivityInsight } from "../components/paper-library/activity-insights.ts";
import {
  buildAuthorItems,
  buildModelItems,
  filterPapers,
  filterProjects,
} from "../components/paper-library/paper-selectors.ts";

const papers = [
  {
    id: "paper-1",
    arxiv_id: "2608.00001",
    url: "https://arxiv.org/pdf/2608.00001",
    title: "Reliable Retrieval",
    authors: ["Ada", "Grace"],
    abstract: "A retrieval study",
    processing_status: "completed",
    processing_model: "gemini-2.5-flash",
    rating: "interested",
  },
  {
    id: "paper-2",
    arxiv_id: "2608.00002",
    url: "https://arxiv.org/pdf/2608.00002",
    title: "Queue Recovery",
    authors: ["Ada"],
    processing_status: "failed",
    processing_model: "gemini-2.5-pro",
    rating: null,
  },
];

const activity = {
  summary: {
    lastQueueRunAt: "2026-08-09T09:00:00.000Z",
    pendingJobs: 1,
    processingJobs: 1,
    failedJobs: 1,
    failedIngests: 1,
    emailErrors: 1,
    reportsWaiting: 1,
    openIssueCount: 3,
  },
  jobs: [
    {
      id: "job-failed",
      paper_id: "paper-2",
      arxiv_id: "2608.00002",
      status: "failed",
      attempts: 3,
      last_error: "Upstream timed out",
      created_at: "2026-08-09T08:00:00.000Z",
      updated_at: "2026-08-09T09:10:00.000Z",
      paper: papers[1],
    },
    {
      id: "job-pending",
      paper_id: "paper-1",
      arxiv_id: "2608.00001",
      status: "pending",
      attempts: 0,
      run_after: "2026-08-09T09:20:00.000Z",
      created_at: "2026-08-09T09:00:00.000Z",
      updated_at: "2026-08-09T09:00:00.000Z",
      paper: papers[0],
    },
  ],
  ingestedMessages: [
    {
      id: "ingest-1",
      gmail_message_id: "gmail-message-123456789",
      subject: "Scholar Inbox digest",
      status: "failed",
      paper_urls: ["https://arxiv.org/abs/2608.00002"],
      error: "Payload rejected",
      created_at: "2026-08-09T09:15:00.000Z",
      updated_at: "2026-08-09T09:15:00.000Z",
    },
  ],
  emailReports: [
    {
      ...papers[0],
      report_email_error: "Provider unavailable",
      report_email_sent_at: null,
      created_at: "2026-08-09T08:30:00.000Z",
      updated_at: "2026-08-09T09:25:00.000Z",
    },
  ],
  auditEvents: [
    {
      id: "audit-1",
      action: "paper_rating_updated",
      resource_type: "paper",
      resource_id: "paper-1",
      metadata: { rating: "interested", source: "email_link" },
      created_at: "2026-08-09T09:30:00.000Z",
    },
  ],
};

test("activity events normalize sources, resolve papers, sort, and filter", () => {
  const events = buildActivityEvents(activity, papers);

  assert.equal(events.length, 5);
  assert.equal(events[0].id, "audit-audit-1");
  assert.equal(events[0].title, "Paper verdict updated");
  assert.equal(events[0].subtitle, "Reliable Retrieval");
  assert.equal(events[0].paperId, "paper-1");
  assert.deepEqual(
    events[0].chips.map((chip) => chip.label),
    ["Save", "Source: email link"],
  );

  assert.deepEqual(
    filterActivityEvents(events, {
      category: "jobs",
      status: "error",
      searchQuery: "queue recovery",
    }).map((event) => event.id),
    ["job-job-failed"],
  );
  assert.deepEqual(
    filterActivityEvents(events, {
      category: "reports",
      status: "error",
      searchQuery: "provider",
    }).map((event) => event.id),
    ["report-paper-1"],
  );
});

test("activity insights derive queue ordering and the open issue shortlist", () => {
  const queue = buildActivityInsight("queue", activity);
  const issues = buildActivityInsight("open_issues", activity);

  assert.deepEqual(
    queue.items.map((item) => item.id),
    ["job-insight-job-pending"],
  );
  assert.deepEqual(
    issues.items.map((item) => item.id),
    [
      "job-insight-job-failed",
      "ingest-insight-ingest-1",
      "report-insight-paper-1",
    ],
  );
  assert.equal(issues.items[2].action?.kind, "resend_report_email");
});

test("paper selectors rank directories and combine view, search, and verdict filters", () => {
  const authors = buildAuthorItems(papers);
  const models = buildModelItems(papers);

  assert.deepEqual(
    authors.map(({ name, count, ratedCount }) => ({
      name,
      count,
      ratedCount,
    })),
    [
      { name: "Ada", count: 2, ratedCount: 1 },
      { name: "Grace", count: 1, ratedCount: 1 },
    ],
  );
  assert.deepEqual(
    models.map((model) => model.name),
    ["Gemini 2.5 Flash", "Gemini 2.5 Pro"],
  );
  assert.deepEqual(
    filterPapers({
      authorFilter: "Ada",
      modelFilter: null,
      papers,
      ratingFilter: "unrated",
      searchQuery: "recovery",
      viewMode: "failed",
    }).map((paper) => paper.id),
    ["paper-2"],
  );

  const projects = [
    {
      id: "project-1",
      paper_id: "paper-1",
      idea_text: "Benchmark the retriever",
      status: "saved",
      paper: papers[0],
    },
  ];
  assert.equal(
    filterProjects({ projects, searchQuery: "grace" }).length,
    1,
  );
  assert.equal(
    filterProjects({ projects, searchQuery: "unrelated" }).length,
    0,
  );
});
