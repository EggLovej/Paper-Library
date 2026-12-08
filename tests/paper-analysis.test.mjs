import assert from "node:assert/strict";
import test from "node:test";

import {
  buildReadBatchParams,
  estimateCostUsd,
  readPaperWithClaude,
  scorePaperWithClaude,
} from "../lib/analysis/claude.ts";
import {
  buildReadInstruction,
  buildScoreInput,
  READ_PROMPT_VERSION,
  SCORE_PROMPT_VERSION,
} from "../lib/analysis/prompts.ts";
import { pickRelatedShortlist } from "../lib/analysis/related.ts";
import {
  normalizeBrief,
  normalizeRelevance,
  StoredBriefSchema,
} from "../lib/analysis/schema.ts";
import { ExternalRequestError } from "../lib/external-request.ts";

function createBrief(overrides = {}) {
  return {
    tldr: "Nested adapters match full LoRA at a quarter of the rank.",
    tldr_plain:
      "Fine-tuning add-ons for language models come in sizes. One add-on trained this way can be cut down to any size and still works about as well.",
    paper_type: "method",
    claims: [
      {
        claim: "One adapter serves every rank.",
        evidence: "GLUE average 86.1 against 86.3 for separate adapters.",
        where: "Table 2, p. 6",
      },
    ],
    method: "Trains nested low-rank adapters with one loss per prefix.",
    caveats: ["Only tested on models below one billion parameters."],
    novelty: "Applies Matryoshka training to LoRA ranks.",
    novelty_plain:
      "Until now each size needed its own training run. Here one run covers them all.",
    projects: [
      {
        title: "One adapter for every phone",
        idea: "Train one nested adapter on a small chat model and ship the largest prefix each device can hold.",
        gain: "Practical use: one download instead of four.",
        cost: "Two weekends and about $20 of GPU time.",
        plain:
          "Train one add-on and cut it to fit each device. It takes two weekends and a little rented computing.",
      },
      {
        title: "Do nested ranks transfer across tasks?",
        idea: "Reuse the paper's code to test whether a prefix trained on one task still helps on another.",
        gain: "Scientific contribution: a result the paper leaves open.",
        cost: "A week of evenings on a free GPU tier.",
        plain:
          "Check whether the cut-down add-on still helps on a job it was not trained for. A week of evenings, no money.",
      },
    ],
    links: [{ kind: "code", url: "https://github.com/example/nested-lora" }],
    tags: ["low-rank adaptation", "matryoshka"],
    reading_guide: "Start with Table 2 on page 6.",
    ...overrides,
  };
}

const usage = {
  input_tokens: 50_000,
  output_tokens: 2_000,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
};

// Stands in for the SDK client: returns one prepared message and keeps the
// request it was given, and every upload and deletion.
function createFakeClient(message, { deleteFails = false } = {}) {
  const requests = [];
  const uploads = [];
  const deleted = [];

  return {
    requests,
    uploads,
    deleted,
    files: {
      async upload(params) {
        uploads.push(params);

        return { id: `file_${uploads.length}` };
      },
      async delete(fileId) {
        if (deleteFails) {
          throw new Error("The file storage did not answer.");
        }

        deleted.push(fileId);

        return { id: fileId };
      },
    },
    messages: {
      stream(params) {
        requests.push(params);

        return {
          async finalMessage() {
            if (message instanceof Error) {
              throw message;
            }

            return { model: "claude-opus-5-5", usage, ...message };
          },
        };
      },
    },
  };
}

test("a brief is cut down to the lengths the app shows", () => {
  const brief = normalizeBrief(
    createBrief({
      tldr: "  Nested adapters\n match   full LoRA. ",
      tldr_plain: "  One add-on,\n every   size. ",
      novelty_plain: " One run  covers them all. ",
      projects: [
        {
          title: "  One adapter\n for every phone ",
          idea: " Ship the  largest prefix. ",
          gain: " Practical  use. ",
          cost: " Two  weekends. ",
          plain: " Cut it  to fit. ",
        },
        { title: " ", idea: "No title.", gain: "", cost: "", plain: "" },
        { title: "No idea", idea: "  ", gain: "", cost: "", plain: "" },
        { title: "Second", idea: "Kept.", gain: "", cost: "", plain: "" },
        { title: "Third", idea: "One too many.", gain: "", cost: "", plain: "" },
      ],
      claims: Array.from({ length: 6 }, (_, index) => ({
        claim: `Claim ${index}`,
        evidence: "Evidence",
        where: "p. 1",
      })),
      caveats: ["One", " ", "Two", "Three", "Four", "Five"],
      tags: ["LoRA", "lora", " Dense  Retrieval ", "a", "b", "c", "d"],
      links: [
        { kind: "code", url: " https://github.com/example/repo " },
        { kind: "code", url: "https://github.com/example/repo" },
        { kind: "other", url: "javascript:alert(1)" },
        { kind: "data", url: "not a url" },
      ],
    }),
  );

  assert.equal(brief.tldr, "Nested adapters match full LoRA.");
  assert.equal(brief.tldr_plain, "One add-on, every size.");
  assert.equal(brief.novelty_plain, "One run covers them all.");
  assert.deepEqual(brief.projects, [
    {
      title: "One adapter for every phone",
      idea: "Ship the largest prefix.",
      gain: "Practical use.",
      cost: "Two weekends.",
      plain: "Cut it to fit.",
    },
    { title: "Second", idea: "Kept.", gain: "", cost: "", plain: "" },
  ]);
  assert.equal(brief.claims.length, 4);
  assert.deepEqual(brief.caveats, ["One", "Two", "Three", "Four"]);
  assert.deepEqual(brief.tags, ["lora", "dense retrieval", "a", "b", "c"]);
  assert.deepEqual(brief.links, [
    { kind: "code", url: "https://github.com/example/repo" },
  ]);
});

test("a brief from before plain English and projects existed is still read", () => {
  const earlier = createBrief();

  delete earlier.tldr_plain;
  delete earlier.novelty_plain;
  delete earlier.projects;

  const stored = StoredBriefSchema.parse(earlier);

  assert.equal(stored.tldr, earlier.tldr);
  assert.equal(stored.tldr_plain, undefined);
  assert.equal(stored.projects, undefined);
  assert.equal(StoredBriefSchema.parse(createBrief()).projects.length, 2);
});

test("relevance keeps its score in range and only names offered papers", () => {
  const relevance = normalizeRelevance(
    {
      label: "read",
      score: 9,
      reason: "  It is  on your topic. ",
      reason_plain: "  It is about  what you follow. ",
      related: [
        { arxiv_id: "2605.07850", note: "extends  it" },
        { arxiv_id: "2605.07850", note: "again" },
        { arxiv_id: "9999.99999", note: "not in the library" },
      ],
    },
    ["2605.07850", "2506.02153"],
  );

  assert.equal(relevance.score, 5);
  assert.equal(relevance.reason, "It is on your topic.");
  assert.equal(relevance.reason_plain, "It is about what you follow.");
  assert.deepEqual(relevance.related, [
    { arxiv_id: "2605.07850", note: "extends it" },
  ]);
  assert.equal(
    normalizeRelevance({ ...relevance, score: -3 }, []).score,
    1,
  );
  assert.deepEqual(normalizeRelevance(relevance, []).related, []);
});

test("the shortlist holds the closest library papers and never the paper itself", () => {
  const target = {
    arxivId: "2612.00001",
    title: "Elastic Embeddings for Document Retrieval",
    tags: ["dense retrieval", "matryoshka"],
    summary: "Truncatable embeddings keep recall on BEIR.",
  };
  const library = [
    {
      arxivId: "2612.00001",
      title: target.title,
      tags: target.tags,
      summary: target.summary,
      verdict: null,
    },
    {
      arxivId: "2606.07654",
      title: "Matryoshka Embeddings Across Modalities",
      tags: ["matryoshka", "dense retrieval"],
      summary: "Nested embeddings for image and text retrieval.",
      verdict: "interested",
    },
    {
      arxivId: "2605.04217",
      title: "A Rotary Positional Encoding with Jordan Blocks",
      tags: ["positional encoding"],
      summary: "A new rotary encoding.",
      verdict: "not_interested",
    },
    {
      arxivId: "2412.07947",
      title: "Document Retrieval with Small Models",
      tags: [],
      summary: "Search on a budget.",
      verdict: "maybe",
    },
    // One shared title word is not enough to count as related.
    {
      arxivId: "2506.02153",
      title: "Retrieval-Augmented Agents",
      tags: [],
      summary: "Agents that look things up.",
      verdict: "interested",
    },
  ];

  const shortlist = pickRelatedShortlist(target, library);

  assert.deepEqual(
    shortlist.map((paper) => paper.arxivId),
    ["2606.07654", "2412.07947"],
  );
  assert.deepEqual(
    pickRelatedShortlist(target, library, 1).map((paper) => paper.arxivId),
    ["2606.07654"],
  );
});

test("the read instruction offers the library's tags for reuse", () => {
  const instruction = buildReadInstruction({
    arxivId: "2612.00001",
    title: "Elastic Embeddings",
    authors: ["Ada Lovelace", "Alan Turing"],
    knownTags: ["dense retrieval", "matryoshka"],
  });

  assert.match(instruction, /arXiv paper 2612\.00001/);
  assert.match(instruction, /Title: Elastic Embeddings/);
  assert.match(instruction, /Authors: Ada Lovelace, Alan Turing/);
  assert.match(instruction, /dense retrieval, matryoshka/);
  assert.doesNotMatch(
    buildReadInstruction({ arxivId: "2612.00001" }),
    /Tags already used/,
  );
});

test("the score input carries the profile, the brief and earlier verdicts", () => {
  const input = buildScoreInput({
    profile: "  I follow retrieval.  ",
    paper: {
      arxivId: "2612.00001",
      title: "Elastic Embeddings",
      authors: ["Ada Lovelace"],
      brief: createBrief(),
    },
    shortlist: [
      {
        arxivId: "2606.07654",
        title: "Matryoshka Embeddings",
        summary: "Nested embeddings.",
        verdict: "interested",
      },
      {
        arxivId: "2605.04217",
        title: null,
        summary: null,
        verdict: null,
      },
    ],
  });

  assert.match(input, /<profile>\nI follow retrieval\.\n<\/profile>/);
  assert.match(input, /"tldr": "Nested adapters match full LoRA/);
  assert.match(input, /"novelty": "Applies Matryoshka training/);
  // The judge reads the technical brief only: the plain-English versions say
  // the same thing again, and the projects are not about relevance.
  assert.doesNotMatch(input, /tldr_plain|novelty_plain|"projects"/);
  assert.doesNotMatch(input, /One adapter for every phone/);
  assert.match(input, /- id: 2606\.07654\n {2}title: Matryoshka Embeddings\n {2}verdict: saved\n {2}summary: Nested embeddings\./);
  assert.match(input, /title: \(untitled\)\n {2}verdict: no verdict yet/);

  const withoutShortlist = buildScoreInput({
    profile: "I follow retrieval.",
    paper: {
      arxivId: "2612.00001",
      title: null,
      authors: [],
      brief: createBrief(),
    },
    shortlist: [],
  });

  assert.match(withoutShortlist, /nothing in the library is close/);
});

test("the cost of a call follows from its token counts", () => {
  assert.equal(
    estimateCostUsd("claude-opus-5-5", {
      inputTokens: 50_000,
      outputTokens: 2_000,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
    }),
    0.24,
  );
  assert.equal(
    estimateCostUsd("some-other-model", {
      inputTokens: 1,
      outputTokens: 1,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
    }),
    null,
  );
});

test("a read sends the PDF first and returns a tidy brief with its cost data", async () => {
  const client = createFakeClient({
    stop_reason: "end_turn",
    content: [
      { type: "thinking", thinking: "" },
      {
        type: "text",
        text: JSON.stringify(createBrief({ tags: ["LoRA", "lora"] })),
      },
    ],
  });

  const result = await readPaperWithClaude(
    { pdf: new Uint8Array([37, 80, 68, 70]), arxivId: "2612.00001" },
    { client },
  );

  assert.equal(result.status, "completed");
  assert.deepEqual(result.output.tags, ["lora"]);
  assert.equal(result.output.projects.length, 2);
  assert.match(result.output.tldr_plain, /cut down to any size/);
  assert.equal(result.run.model, "claude-opus-5-5");
  assert.equal(result.run.stopReason, "end_turn");
  assert.equal(result.run.usage.inputTokens, 50_000);

  const [request] = client.requests;
  const [document, instruction] = request.messages[0].content;

  assert.equal(document.type, "document");
  assert.equal(document.source.media_type, "application/pdf");
  assert.equal(document.source.data, "JVBERg==");
  assert.equal(instruction.type, "text");
  assert.equal(request.output_config.effort, "high");
  assert.equal(request.output_config.format.type, "json_schema");
  assert.equal(request.thinking, undefined);
  assert.equal(client.uploads.length, 0);
});

// One byte more than a request may carry.
function createLargePdf() {
  const pdf = new Uint8Array(20 * 1024 * 1024 + 1);

  pdf.set([37, 80, 68, 70]);

  return pdf;
}

const completedRead = {
  stop_reason: "end_turn",
  content: [{ type: "text", text: JSON.stringify(createBrief()) }],
};

test("a PDF too large for a request is uploaded, read from there and deleted", async () => {
  const client = createFakeClient(completedRead);
  const pdf = createLargePdf();

  const result = await readPaperWithClaude(
    { pdf, arxivId: "2612.00001", title: "Nested adapters" },
    { client },
  );

  assert.equal(result.status, "completed");

  const [upload] = client.uploads;

  assert.equal(client.uploads.length, 1);
  assert.equal(upload.file.name, "2612.00001.pdf");
  assert.equal(upload.file.type, "application/pdf");
  assert.equal(upload.file.size, pdf.byteLength);
  assert.equal(upload.expires_in_seconds, 3_600);

  const [document, instruction] = client.requests[0].messages[0].content;

  assert.deepEqual(document, {
    type: "document",
    source: { type: "file", file_id: "file_1" },
  });
  assert.match(instruction.text, /Nested adapters/);
  assert.deepEqual(client.deleted, ["file_1"]);
});

test("the upload is deleted when the read fails, and a failed deletion does not hide the read", async () => {
  const failing = createFakeClient(new Error("The stream broke."));

  await assert.rejects(
    readPaperWithClaude(
      { pdf: createLargePdf(), arxivId: "2612.00001" },
      { client: failing },
    ),
    ExternalRequestError,
  );
  assert.deepEqual(failing.deleted, ["file_1"]);

  const stuck = createFakeClient(completedRead, { deleteFails: true });
  const result = await readPaperWithClaude(
    { pdf: createLargePdf(), arxivId: "2612.00001" },
    { client: stuck },
  );

  assert.equal(result.status, "completed");
  assert.deepEqual(stuck.deleted, []);
});

test("a batch request carries the PDF or points to its upload", () => {
  const inline = buildReadBatchParams(
    { pdf: new Uint8Array([37, 80, 68, 70]), arxivId: "2612.00001" },
    "claude-opus-5-5",
  );
  const uploaded = buildReadBatchParams(
    { fileId: "file_abc", arxivId: "2612.00001" },
    "claude-opus-5-5",
  );

  assert.equal(inline.messages[0].content[0].source.data, "JVBERg==");
  assert.deepEqual(uploaded.messages[0].content[0].source, {
    type: "file",
    file_id: "file_abc",
  });
  assert.deepEqual(uploaded.messages[0].content[1], inline.messages[0].content[1]);
  assert.deepEqual(uploaded.output_config, inline.output_config);
});

test("a refusal is reported as one and not as a broken answer", async () => {
  const client = createFakeClient({
    stop_reason: "refusal",
    stop_details: { category: "cyber", explanation: null },
    content: [{ type: "text", text: "I can't help with that." }],
  });

  const result = await readPaperWithClaude(
    { pdf: new Uint8Array([1]), arxivId: "2612.00002" },
    { client },
  );

  assert.equal(result.status, "refused");
  assert.equal(result.category, "cyber");
  assert.equal(result.run.stopReason, "refusal");
});

test("an answer that was cut off or malformed can be tried again", async () => {
  for (const message of [
    { stop_reason: "max_tokens", content: [{ type: "text", text: "{" }] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "not json" }] },
    { stop_reason: "end_turn", content: [] },
  ]) {
    await assert.rejects(
      readPaperWithClaude(
        { pdf: new Uint8Array([1]), arxivId: "2612.00003" },
        { client: createFakeClient(message) },
      ),
      (error) =>
        error instanceof ExternalRequestError &&
        error.service === "anthropic" &&
        error.retryable === true,
    );
  }
});

test("a paper too long for the model fails for good", async () => {
  await assert.rejects(
    readPaperWithClaude(
      { pdf: new Uint8Array([1]), arxivId: "2612.00004" },
      {
        client: createFakeClient({
          stop_reason: "model_context_window_exceeded",
          content: [],
        }),
      },
    ),
    /too long for the model/,
  );
});

test("a score keeps the profile out of the stored prompt and drops unknown papers", async () => {
  const client = createFakeClient({
    stop_reason: "end_turn",
    content: [
      {
        type: "text",
        text: JSON.stringify({
          label: "read",
          score: 7,
          reason: "It is on your topic.",
          reason_plain: "It is about what you follow.",
          related: [
            { arxiv_id: "2606.07654", note: "extends" },
            { arxiv_id: "1234.56789", note: "invented" },
          ],
        }),
      },
    ],
  });

  const result = await scorePaperWithClaude(
    {
      profile: "A private statement about retrieval.",
      paper: {
        arxivId: "2612.00001",
        title: "Elastic Embeddings",
        authors: [],
        brief: createBrief(),
      },
      shortlist: [
        {
          arxivId: "2606.07654",
          title: "Matryoshka Embeddings",
          summary: null,
          verdict: "interested",
        },
      ],
    },
    { client },
  );

  assert.equal(result.status, "completed");
  assert.equal(result.output.score, 5);
  assert.equal(result.output.reason_plain, "It is about what you follow.");
  assert.deepEqual(result.output.related, [
    { arxiv_id: "2606.07654", note: "extends" },
  ]);
  assert.doesNotMatch(result.run.promptText, /private statement/);
  assert.match(
    client.requests[0].messages[0].content[0].text,
    /A private statement about retrieval\./,
  );
  assert.equal(client.requests[0].output_config.effort, "low");
});

test("the prompts carry the version that asks for plain English and projects", () => {
  assert.equal(READ_PROMPT_VERSION, "read-v2");
  assert.equal(SCORE_PROMPT_VERSION, "score-v2");
});
