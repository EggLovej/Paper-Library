import assert from "node:assert/strict";
import test from "node:test";

import { recordPaperGenerationRun } from "../lib/paper-generation-runs.ts";
import { runScholarEmailPaperPipeline } from "../lib/papers/scholar-email-pipeline.ts";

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
