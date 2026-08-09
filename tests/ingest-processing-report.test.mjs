import assert from "node:assert/strict";
import test from "node:test";

import { logEmailRatingActionAuditEvent } from "../lib/auth/audit.ts";
import { recordPaperGenerationRun } from "../lib/paper-generation-runs.ts";
import { processPaper } from "../lib/paper-processing.ts";
import { runScholarEmailPaperPipeline } from "../lib/papers/scholar-email-pipeline.ts";

const summary = {
  title: "Tracked paper",
  authors: ["Ada Researcher"],
  abstract: "A useful abstract.",
  overview: "A faithful overview.",
  overview_easy: "An accessible overview.",
  overview_caveman: "Paper finds useful thing.",
  main_contributions: "A careful contribution.",
  main_contributions_easy: "The work adds a careful result.",
  main_contributions_caveman: "New result good.",
  prior_work_delta: "It improves the baseline.",
  prior_work_delta_easy: "It does better than prior work.",
  prior_work_delta_caveman: "Better than old way.",
  project_ideas: ["Reproduce the main result."],
};

test("ingest flows through processing to report delivery", async () => {
  const trace = [];
  const submittedPapers = [];
  const deliveredReports = [];

  const pipeline = await runScholarEmailPaperPipeline({
    paperUrls: ["https://www.scholar-inbox.com/login?paper_id=42&sha_key=secret"],
    autoProcessLimit: 1,
    async submitPaper(paperUrl) {
      trace.push("ingest");
      const paper = {
        status: "accepted",
        paperId: "paper-42",
        arxivId: "2401.00042",
        paperUrl,
      };
      submittedPapers.push(paper);
      return paper;
    },
    async processJobs(limit) {
      assert.equal(limit, 1);
      assert.equal(submittedPapers.length, 1, "processing starts after ingest");
      trace.push("processing");

      const report = {
        paperId: submittedPapers[0].paperId,
        arxivId: submittedPapers[0].arxivId,
        overview: "A faithful overview.",
      };
      trace.push("report_delivery");
      deliveredReports.push(report);

      return [
        {
          jobId: "job-42",
          paperId: report.paperId,
          status: "completed",
          reportEmailStatus: "sent",
        },
      ];
    },
  });

  assert.deepEqual(trace, ["ingest", "processing", "report_delivery"]);
  assert.equal(pipeline.papersQueued, 1);
  assert.equal(pipeline.processingError, null);
  assert.equal(pipeline.processingResults[0].reportEmailStatus, "sent");
  assert.deepEqual(deliveredReports, [
    {
      paperId: "paper-42",
      arxivId: "2401.00042",
      overview: "A faithful overview.",
    },
  ]);
});

test("generation tracking returns a stable run id without entering the critical path", async () => {
  const insertedRows = [];
  const supabase = {
    from(table) {
      assert.equal(table, "paper_generation_runs");
      return {
        insert(row) {
          insertedRows.push(row);
          return {
            select(columns) {
              assert.equal(columns, "id");
              return {
                async single() {
                  return { data: { id: "run-42" }, error: null };
                },
              };
            },
          };
        },
      };
    },
  };

  const result = await recordPaperGenerationRun(supabase, {
    jobId: "job-42",
    claimToken: "claim-42",
    paperId: "paper-42",
    arxivId: "2401.00042",
    model: "gemini-2.5-flash",
    promptVersion: "summary-v1",
    promptText: "Summarize faithfully.",
    status: "completed",
    acceptanceStatus: "pending",
    output: { title: "Tracked" },
    latencyMs: 123,
  });

  assert.deepEqual(result, { ok: true, runId: "run-42", error: null });
  assert.equal(insertedRows[0].prompt_version, "summary-v1");
  assert.equal(insertedRows[0].model, "gemini-2.5-flash");
  assert.equal(insertedRows[0].latency_ms, 123);
  assert.equal(insertedRows[0].job_id, "job-42");
  assert.equal(insertedRows[0].claim_token, "claim-42");
  assert.equal(insertedRows[0].acceptance_status, "pending");
});

test("paper processing records and accepts generation output before delivery", async () => {
  const trace = [];
  const generationInputs = [];
  const auditEvents = [];
  const supabase = {
    async rpc(name, args) {
      trace.push(name);

      if (name === "begin_paper_processing_attempt") {
        assert.equal(args.p_claim_token, "claim-42");
        return {
          data: [
            {
              lease_active: true,
              accepted_generation_run_id: null,
              accepted_output: null,
              accepted_model: null,
            },
          ],
          error: null,
        };
      }

      if (name === "accept_paper_generation_run") {
        assert.equal(args.p_generation_run_id, "run-42");
        assert.equal(args.p_summary_overview, summary.overview);
        return { data: true, error: null };
      }

      if (name === "prepare_paper_report_delivery") {
        assert.equal(args.p_generation_run_id, "run-42");
        return {
          data: [{ action: "send", idempotency_key: "report-job-42" }],
          error: null,
        };
      }

      if (name === "finalize_paper_report_delivery") {
        assert.equal(args.p_status, "sent");
        return { data: true, error: null };
      }

      assert.fail(`Unexpected RPC: ${name}`);
    },
  };

  const result = await processPaper(
    supabase,
    {
      jobId: "job-42",
      claimToken: "claim-42",
      paperId: "paper-42",
      arxivId: "2401.00042",
    },
    {
      async summarize(arxivId) {
        trace.push("summarize");
        assert.equal(arxivId, "2401.00042");
        return { model: "gemini-test", summary };
      },
      async recordGeneration(client, input) {
        trace.push("record_generation");
        assert.equal(client, supabase);
        generationInputs.push(input);
        return { ok: true, runId: "run-42", error: null };
      },
      async sendReport(input, options) {
        trace.push("send_report");
        assert.equal(input.overview, summary.overview);
        assert.equal(options.idempotencyKey, "report-job-42");
        return { status: "sent", id: "email-42" };
      },
      async logAudit(client, event) {
        trace.push("audit");
        assert.equal(client, supabase);
        auditEvents.push(event);
        return { ok: true, error: null };
      },
    },
  );

  assert.equal(result.status, "completed");
  assert.equal(result.generationRunId, "run-42");
  assert.deepEqual(result.reportEmail, { status: "sent", id: "email-42" });
  assert.deepEqual(
    trace,
    [
      "begin_paper_processing_attempt",
      "summarize",
      "record_generation",
      "accept_paper_generation_run",
      "prepare_paper_report_delivery",
      "send_report",
      "finalize_paper_report_delivery",
      "audit",
    ],
  );
  assert.equal(generationInputs[0].status, "completed");
  assert.equal(generationInputs[0].acceptanceStatus, "pending");
  assert.equal(generationInputs[0].model, "gemini-test");
  assert.deepEqual(generationInputs[0].output, summary);
  assert.deepEqual(auditEvents, [
    {
      action: "paper_report_email_sent",
      resourceType: "paper",
      resourceId: "paper-42",
      metadata: {
        source: "queue_runner",
        arxivId: "2401.00042",
        model: "gemini-test",
        emailId: "email-42",
        jobId: "job-42",
      },
    },
  ]);
});

test("email rating behavior records a complete audit event", async () => {
  const insertedRows = [];
  const supabase = {
    from(table) {
      assert.equal(table, "admin_audit_events");
      return {
        async insert(row) {
          insertedRows.push(row);
          return { error: null };
        },
      };
    },
  };
  const request = new Request("https://sieve.example/api/papers/paper-42/rate", {
    method: "POST",
    headers: {
      "x-forwarded-for": "203.0.113.42, 10.0.0.1",
      "user-agent": "ArXiv-Sieve-Test/1.0",
    },
  });

  const result = await logEmailRatingActionAuditEvent(supabase, request, {
    paperId: "paper-42",
    rating: "interested",
    actionNonce: "nonce-42",
  });

  assert.deepEqual(result, { ok: true, error: null });
  assert.deepEqual(insertedRows, [
    {
      action: "paper_rating_updated",
      resource_type: "paper",
      resource_id: "paper-42",
      metadata: {
        rating: "interested",
        source: "email_link",
        actionNonce: "nonce-42",
      },
      ip_address: "203.0.113.42",
      user_agent: "ArXiv-Sieve-Test/1.0",
    },
  ]);
});
