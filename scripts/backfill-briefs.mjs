// Gives the papers that were read before briefs existed a brief of their own,
// and the briefs from before the plain-English versions and the projects
// existed a new one.
// The reads go through the Message Batches API, which costs half as much as a
// live read and usually finishes within the hour.
//
//   node --experimental-strip-types --env-file=.env.backfill scripts/backfill-briefs.mjs plan
//   node --experimental-strip-types --env-file=.env.backfill scripts/backfill-briefs.mjs submit --limit 5
//   node --experimental-strip-types --env-file=.env.backfill scripts/backfill-briefs.mjs collect
//
// The env file needs NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and
// ANTHROPIC_API_KEY of the library to work on. `submit` and `collect` change
// that library; `plan` only reads. Nothing is emailed.
//
// A PDF too large to sit inside a request is uploaded to Claude's file storage
// by `submit` and deleted from there by `collect`.
//
// The relevance is not judged here: `collect` queues the papers that still
// wait for a verdict, and the app judges them against the stored profile.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";

import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@supabase/supabase-js";

import {
  buildReadBatchParams,
  deleteUploadedPdf,
  estimateCostUsd,
  needsUpload,
  readResultFromBatchMessage,
  uploadPaperPdf,
} from "../lib/analysis/claude.ts";
import { getClaudeModel } from "../lib/analysis/models.ts";
import { rankKnownTags } from "../lib/analysis/related.ts";
import { recordAnalysisRun } from "../lib/analysis/runs.ts";
import { fetchArxivMetadata } from "../lib/arxiv-metadata.ts";
import { downloadArxivPdf } from "../lib/arxiv-pdf.ts";

const WORK_DIRECTORY = path.resolve(".backfill");
const STATE_FILE = path.join(WORK_DIRECTORY, "state.json");
const PDF_DIRECTORY = path.join(WORK_DIRECTORY, "pdfs");

// A batch may hold 256 MB. PDFs grow by a third when encoded, so this leaves
// a wide margin.
const MAX_BATCH_PDF_BYTES = 120 * 1024 * 1024;
// A PDF too large to sit inside a request is uploaded to Claude instead. A
// batch may take a day, and the upload has to outlive it; `collect` deletes it.
const UPLOAD_LIFETIME_SECONDS = 3 * 24 * 60 * 60;
// arXiv asks automated readers to leave a few seconds between requests.
const ARXIV_PAUSE_MS = 3_000;
const BATCH_DISCOUNT = 0.5;
// Measured on eleven papers: a live read costs about 31 cents.
const ESTIMATED_LIVE_READ_USD = 0.31;

const { positionals, values: flags } = parseArgs({
  allowPositionals: true,
  options: {
    limit: { type: "string" },
    ids: { type: "string" },
  },
});
const [command] = positionals;

function fail(message) {
  console.error(message);
  process.exit(1);
}

function createSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;

  if (!url || !key) {
    fail("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.");
  }

  console.log(`Library: ${new URL(url).host}`);

  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function createAnthropic() {
  if (!process.env.ANTHROPIC_API_KEY) {
    fail("ANTHROPIC_API_KEY is required.");
  }

  return new Anthropic();
}

async function loadState() {
  try {
    return JSON.parse(await readFile(STATE_FILE, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") {
      return { batches: [] };
    }

    throw error;
  }
}

async function saveState(state) {
  await mkdir(WORK_DIRECTORY, { recursive: true });
  await writeFile(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
}

// Batch request ids may not contain a dot.
function toCustomId(arxivId) {
  return `arxiv_${arxivId.replace(/[^a-zA-Z0-9]/g, "_")}`;
}

// Papers that have no brief yet, or one from before the plain-English versions
// and the projects existed, leaving out those already sitting in a batch that
// has not been collected.
async function loadPapersToRead(supabase, state) {
  const { data, error } = await supabase
    .from("papers")
    .select("id, arxiv_id, title, authors, rating")
    .eq("processing_status", "completed")
    .or("brief.is.null,brief->>tldr_plain.is.null")
    .order("created_at", { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  const inFlight = new Set(
    state.batches
      .filter((batch) => !batch.collectedAt)
      .flatMap((batch) => batch.papers.map((paper) => paper.paperId)),
  );
  const wantedIds = flags.ids ? new Set(flags.ids.split(",")) : null;
  const papers = data
    .filter((paper) => !inFlight.has(paper.id))
    .filter((paper) => !wantedIds || wantedIds.has(paper.arxiv_id));
  const limit = flags.limit ? Number.parseInt(flags.limit, 10) : papers.length;

  if (!Number.isInteger(limit) || limit < 1) {
    fail("--limit takes a positive whole number.");
  }

  return { papers: papers.slice(0, limit), inFlight: inFlight.size };
}

async function loadKnownTags(supabase) {
  const { data, error } = await supabase
    .from("papers")
    .select("tags")
    .not("tags", "eq", "{}");

  if (error) {
    throw new Error(error.message);
  }

  return rankKnownTags(data.map((row) => row.tags));
}

async function loadPdf(arxivId) {
  const file = path.join(PDF_DIRECTORY, `${arxivId}.pdf`);

  try {
    return { pdf: new Uint8Array(await readFile(file)), downloaded: false };
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }

  const pdf = await downloadArxivPdf(arxivId);

  await mkdir(PDF_DIRECTORY, { recursive: true });
  await writeFile(file, pdf);

  return { pdf, downloaded: true };
}

async function plan() {
  const supabase = createSupabase();
  const state = await loadState();
  const { papers, inFlight } = await loadPapersToRead(supabase, state);
  const estimate = papers.length * ESTIMATED_LIVE_READ_USD * BATCH_DISCOUNT;

  console.log(`${papers.length} papers have no brief yet.`);
  console.log(`${inFlight} more are in a batch that has not been collected.`);
  console.log(`Estimated cost of reading them in a batch: $${estimate.toFixed(2)}`);

  for (const paper of papers.slice(0, 15)) {
    console.log(`  ${paper.arxiv_id}  ${paper.title ?? "(untitled)"}`);
  }

  if (papers.length > 15) {
    console.log(`  ... and ${papers.length - 15} more`);
  }
}

async function submit() {
  const supabase = createSupabase();
  const anthropic = createAnthropic();
  const state = await loadState();
  const { papers } = await loadPapersToRead(supabase, state);

  if (papers.length === 0) {
    console.log("Nothing to read.");
    return;
  }

  // The earlier model transcribed titles and authors from the PDF. arXiv's
  // own record replaces them.
  const metadata = await fetchArxivMetadata(papers.map((paper) => paper.arxiv_id));

  for (const paper of papers) {
    const found = metadata.get(paper.arxiv_id);

    if (!found) {
      continue;
    }

    paper.title = found.title;
    paper.authors = found.authors;

    const { error } = await supabase
      .from("papers")
      .update({
        title: found.title,
        authors: found.authors,
        abstract: found.abstract || null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", paper.id);

    if (error) {
      console.warn(`${paper.arxiv_id}: metadata not stored (${error.message})`);
    }
  }

  const knownTags = await loadKnownTags(supabase);
  const model = getClaudeModel();
  let pending = [];
  let pendingBytes = 0;

  async function sendPending() {
    if (pending.length === 0) {
      return;
    }

    const batch = await anthropic.messages.batches.create({
      requests: pending.map(({ paper, document }) => ({
        custom_id: toCustomId(paper.arxiv_id),
        params: buildReadBatchParams(
          {
            ...document,
            arxivId: paper.arxiv_id,
            title: paper.title,
            authors: paper.authors,
            knownTags,
          },
          model,
        ),
      })),
    });

    // Written at once: a batch that is not on record cannot be collected.
    state.batches.push({
      id: batch.id,
      createdAt: new Date().toISOString(),
      model,
      knownTags,
      papers: pending.map(({ paper, document }) => ({
        customId: toCustomId(paper.arxiv_id),
        paperId: paper.id,
        arxivId: paper.arxiv_id,
        title: paper.title,
        authors: paper.authors,
        // Only set for a PDF that was uploaded.
        fileId: document.fileId,
      })),
    });
    await saveState(state);
    console.log(`Batch ${batch.id}: ${pending.length} papers sent.`);

    pending = [];
    pendingBytes = 0;
  }

  for (const paper of papers) {
    let loaded;

    try {
      loaded = await loadPdf(paper.arxiv_id);
    } catch (error) {
      console.warn(`${paper.arxiv_id}: PDF not available, left out (${error.message})`);
      continue;
    }

    if (loaded.downloaded) {
      await new Promise((resolve) => setTimeout(resolve, ARXIV_PAUSE_MS));
    }

    let document = { pdf: loaded.pdf };
    let bytesInRequest = loaded.pdf.byteLength;

    if (needsUpload(loaded.pdf)) {
      try {
        document = {
          fileId: await uploadPaperPdf(loaded.pdf, paper.arxiv_id, {
            client: anthropic,
            lifetimeSeconds: UPLOAD_LIFETIME_SECONDS,
          }),
        };
        bytesInRequest = 0;
      } catch (error) {
        console.warn(`${paper.arxiv_id}: upload failed, left out (${error.message})`);
        continue;
      }
    }

    if (pendingBytes + bytesInRequest > MAX_BATCH_PDF_BYTES) {
      await sendPending();
    }

    pending.push({ paper, document });
    pendingBytes += bytesInRequest;
  }

  await sendPending();
  console.log("Run `collect` once the batches have ended, usually within the hour.");
}

// Stores the brief as the paper's primary analysis, the same way the app does
// (see store_paper_analysis). That also clears a relevance note judged on
// anything earlier.
async function storeBrief(supabase, paper, result, model) {
  const { error } = await supabase.rpc("store_paper_analysis", {
    p_paper_id: paper.paperId,
    p_model: model,
    p_brief: result.output,
    p_prompt_version: result.run.promptVersion,
    p_tags: result.output.tags,
    p_prefer_primary: true,
  });

  if (error) {
    throw new Error(error.message);
  }
}

// Has the app judge the paper against the interest profile, unless a job for
// it is already waiting. A rescore job reads nothing and sends no email.
async function queueScore(supabase, paper) {
  const { data: stored, error: loadError } = await supabase
    .from("papers")
    .select("rating")
    .eq("id", paper.paperId)
    .maybeSingle();

  if (loadError) {
    throw new Error(loadError.message);
  }

  // A paper that already has a verdict needs no advice on whether to read it.
  if (!stored || stored.rating) {
    return false;
  }

  const { data: activeJob, error: jobError } = await supabase
    .from("paper_processing_jobs")
    .select("id")
    .eq("paper_id", paper.paperId)
    .in("status", ["pending", "processing"])
    .maybeSingle();

  if (jobError) {
    throw new Error(jobError.message);
  }

  if (activeJob) {
    return false;
  }

  const { error } = await supabase.from("paper_processing_jobs").insert({
    paper_id: paper.paperId,
    arxiv_id: paper.arxivId,
    status: "pending",
    kind: "rescore",
  });

  if (error) {
    throw new Error(error.message);
  }

  return true;
}

async function collect() {
  const supabase = createSupabase();
  const anthropic = createAnthropic();
  const state = await loadState();
  const open = state.batches.filter((batch) => !batch.collectedAt);

  if (open.length === 0) {
    console.log("No batch is waiting to be collected.");
    return;
  }

  const totals = { stored: 0, queued: 0, refused: 0, failed: 0, costUsd: 0 };

  for (const batch of open) {
    const status = await anthropic.messages.batches.retrieve(batch.id);

    if (status.processing_status !== "ended") {
      const counts = status.request_counts;

      console.log(
        `Batch ${batch.id}: still running (${counts.succeeded} done, ${counts.processing} to go).`,
      );
      continue;
    }

    const papersByCustomId = new Map(
      batch.papers.map((paper) => [paper.customId, paper]),
    );

    for await (const entry of await anthropic.messages.batches.results(batch.id)) {
      const paper = papersByCustomId.get(entry.custom_id);

      if (!paper) {
        continue;
      }

      if (entry.result.type !== "succeeded") {
        // The paper still has no brief, so the next `submit` takes it again.
        totals.failed += 1;
        console.warn(`${paper.arxivId}: ${entry.result.type}`);
        continue;
      }

      const details = {
        arxivId: paper.arxivId,
        title: paper.title,
        authors: paper.authors,
        knownTags: batch.knownTags,
      };
      let result;

      try {
        result = readResultFromBatchMessage(details, entry.result.message);
      } catch (error) {
        totals.failed += 1;
        console.warn(`${paper.arxivId}: ${error.message}`);
        continue;
      }

      totals.costUsd +=
        (estimateCostUsd(result.run.model, result.run.usage) ?? 0) * BATCH_DISCOUNT;

      if (result.status === "refused") {
        // The paper keeps its earlier summary.
        totals.refused += 1;
        await recordAnalysisRun(supabase, paper, "read", {
          status: "refused",
          run: result.run,
          error: result.explanation ?? "Claude declined to read this paper.",
        });
        console.warn(`${paper.arxivId}: declined (${result.category ?? "no category"})`);
        continue;
      }

      await storeBrief(supabase, paper, result, batch.model ?? getClaudeModel());
      await recordAnalysisRun(supabase, paper, "read", {
        status: "completed",
        run: result.run,
        output: result.output,
      });
      totals.stored += 1;

      if (await queueScore(supabase, paper)) {
        totals.queued += 1;
      }
    }

    // The uploads were only needed while the batch ran.
    for (const paper of batch.papers) {
      if (
        paper.fileId &&
        !(await deleteUploadedPdf(paper.fileId, { client: anthropic }))
      ) {
        console.warn(
          `${paper.arxivId}: the uploaded PDF could not be deleted. It expires on its own.`,
        );
      }
    }

    batch.collectedAt = new Date().toISOString();
    await saveState(state);
    console.log(`Batch ${batch.id}: collected.`);
  }

  console.log(
    `${totals.stored} briefs stored, ${totals.queued} papers queued for a relevance note, ` +
      `${totals.refused} declined, ${totals.failed} failed. Cost about $${totals.costUsd.toFixed(2)}.`,
  );
}

const commands = { plan, submit, collect };

if (!commands[command]) {
  fail("Usage: backfill-briefs.mjs <plan|submit|collect> [--limit N] [--ids id,id]");
}

await commands[command]();
