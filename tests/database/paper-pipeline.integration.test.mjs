import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

import pg from "pg";

import { processPaperProcessingJobs } from "../../lib/jobs/paper-processing-jobs.ts";
import { runScholarEmailPaperPipeline } from "../../lib/papers/scholar-email-pipeline.ts";
import { submitPaperUrl } from "../../lib/papers/submit-paper.ts";

const { Client } = pg;

const BOOLEAN_RPCS = new Set([
  "accept_paper_generation_run",
  "complete_paper_processing_attempt",
  "fail_paper_processing_attempt",
  "finalize_paper_report_delivery",
]);

function getLocalDatabaseUrl() {
  if (process.env.SUPABASE_DB_URL) {
    return process.env.SUPABASE_DB_URL;
  }

  const status = execFileSync(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["supabase", "status", "-o", "json"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const parsed = JSON.parse(status);

  if (typeof parsed.DB_URL !== "string") {
    throw new Error("The local Supabase database URL is unavailable.");
  }

  return parsed.DB_URL;
}

function assertSafeIdentifier(value) {
  if (!/^[a-z][a-z0-9_]*$/.test(value)) {
    throw new Error(`Unsafe database identifier: ${value}`);
  }
}

function createDatabaseCollaborator(client) {
  return {
    async rpc(name, args = {}) {
      assertSafeIdentifier(name);
      const entries = Object.entries(args);

      for (const [key] of entries) {
        assertSafeIdentifier(key);
      }

      const callArguments = entries
        .map(([key], index) => `${key} => $${index + 1}`)
        .join(", ");

      try {
        const result = await client.query(
          `select * from public.${name}(${callArguments})`,
          entries.map(([, value]) => value),
        );

        if (BOOLEAN_RPCS.has(name)) {
          return { data: result.rows[0]?.[name] ?? null, error: null };
        }

        return { data: result.rows, error: null };
      } catch (error) {
        return { data: null, error: { message: error.message } };
      }
    },

    from(table) {
      assertSafeIdentifier(table);

      return {
        insert(row) {
          const entries = Object.entries(row);

          for (const [column] of entries) {
            assertSafeIdentifier(column);
          }

          const columns = entries.map(([column]) => column).join(", ");
          const placeholders = entries
            .map((_, index) => `$${index + 1}`)
            .join(", ");
          const values = entries.map(([, value]) => value);

          async function execute(returning = null, single = false) {
            try {
              const result = await client.query(
                `insert into public.${table} (${columns}) values (${placeholders})${returning ? ` returning ${returning}` : ""}`,
                values,
              );

              return {
                data: returning
                  ? single
                    ? result.rows[0] ?? null
                    : result.rows
                  : null,
                error: null,
              };
            } catch (error) {
              return { data: null, error: { message: error.message } };
            }
          }

          return {
            select(columnsToReturn) {
              assertSafeIdentifier(columnsToReturn);
              return {
                single() {
                  return execute(columnsToReturn, true);
                },
              };
            },
            then(onFulfilled, onRejected) {
              return execute().then(onFulfilled, onRejected);
            },
          };
        },
      };
    },
  };
}

const summary = {
  title: "Database integration paper",
  authors: ["Ada Researcher", "Grace Scientist"],
  abstract: "A database-backed processing test.",
  overview: "The full pipeline persists one accepted result.",
  overview_easy: "The pipeline stores the result safely.",
  overview_caveman: "Pipeline save result.",
  main_contributions: "It exercises application code against PostgreSQL.",
  main_contributions_easy: "It tests the app and database together.",
  main_contributions_caveman: "App and database work together.",
  prior_work_delta: "It replaces migration-text assertions.",
  prior_work_delta_easy: "It checks behavior instead of source words.",
  prior_work_delta_caveman: "Test behavior, not words.",
  project_ideas: ["Extend the fixture with retry recovery."],
};

test("local database completes ingest, processing, delivery, and audit history", async () => {
  const client = new Client({ connectionString: getLocalDatabaseUrl() });
  await client.connect();
  await client.query("begin");

  try {
    const supabase = createDatabaseCollaborator(client);
    const pipeline = await runScholarEmailPaperPipeline({
      paperUrls: ["https://arxiv.org/abs/2608.04201"],
      autoProcessLimit: 1,
      submitPaper: (paperUrl) =>
        submitPaperUrl(supabase, paperUrl, {
          auditSource: "database_integration",
          sourceMessageId: "integration-message-42",
        }),
      processJobs: (limit) =>
        processPaperProcessingJobs(supabase, limit, {
          source: "database_integration",
          processing: {
            async summarize(arxivId) {
              assert.equal(arxivId, "2608.04201");
              return { model: "gemini-integration-test", summary };
            },
            async sendReport(input, options) {
              assert.equal(input.title, summary.title);
              assert.match(options.idempotencyKey, /^paper-report\//);
              return { status: "sent", id: "integration-email-42" };
            },
          },
        }),
    });

    assert.equal(pipeline.papersQueued, 1);
    assert.equal(pipeline.processingError, null);
    assert.equal(pipeline.processingResults.length, 1);
    assert.equal(pipeline.processingResults[0].status, "completed");
    assert.equal(pipeline.processingResults[0].reportEmailStatus, "sent");

    const lifecycle = await client.query(
      `select
         papers.id as paper_id,
         papers.processing_status,
         papers.processing_model,
         papers.summary_overview,
         papers.report_email_sent_at,
         jobs.id as job_id,
         jobs.status as job_status,
         jobs.claim_token,
         runs.id as generation_run_id,
         runs.acceptance_status,
         deliveries.status as delivery_status,
         deliveries.provider_email_id
       from public.papers as papers
       join public.paper_processing_jobs as jobs on jobs.paper_id = papers.id
       join public.paper_generation_runs as runs on runs.job_id = jobs.id
       join public.paper_report_deliveries as deliveries on deliveries.job_id = jobs.id
       where papers.arxiv_id = $1`,
      ["2608.04201"],
    );

    assert.equal(lifecycle.rowCount, 1);
    assert.deepEqual(
      {
        processingStatus: lifecycle.rows[0].processing_status,
        processingModel: lifecycle.rows[0].processing_model,
        overview: lifecycle.rows[0].summary_overview,
        emailSent: lifecycle.rows[0].report_email_sent_at !== null,
        jobStatus: lifecycle.rows[0].job_status,
        claimReleased: lifecycle.rows[0].claim_token === null,
        generationAccepted: lifecycle.rows[0].acceptance_status,
        deliveryStatus: lifecycle.rows[0].delivery_status,
        providerEmailId: lifecycle.rows[0].provider_email_id,
      },
      {
        processingStatus: "completed",
        processingModel: "gemini-integration-test",
        overview: summary.overview,
        emailSent: true,
        jobStatus: "completed",
        claimReleased: true,
        generationAccepted: "accepted",
        deliveryStatus: "sent",
        providerEmailId: "integration-email-42",
      },
    );

    const auditHistory = await client.query(
      `select action
       from public.admin_audit_events
       where resource_id in ($1, $2)
       order by created_at, id`,
      [lifecycle.rows[0].paper_id, lifecycle.rows[0].job_id],
    );

    assert.deepEqual(
      auditHistory.rows.map(({ action }) => action).sort(),
      [
        "paper_accepted_for_processing",
        "paper_processing_job_claimed",
        "paper_report_email_sent",
        "paper_processing_job_completed",
      ].sort(),
    );
  } finally {
    await client.query("rollback");
    await client.end();
  }
});
