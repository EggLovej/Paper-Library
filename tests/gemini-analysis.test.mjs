import assert from "node:assert/strict";
import test from "node:test";

import { readPaperWithGemini } from "../lib/analysis/gemini.ts";
import { READ_SYSTEM_PROMPT } from "../lib/analysis/prompts.ts";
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
    tags: ["Low-Rank Adaptation", "matryoshka"],
    reading_guide: "Start with Table 2 on page 6.",
    ...overrides,
  };
}

const usageMetadata = {
  promptTokenCount: 40_000,
  candidatesTokenCount: 1_500,
  thoughtsTokenCount: 500,
};

// Stands in for the SDK client: returns one prepared response and keeps the
// request it was given.
function createFakeClient(response) {
  const requests = [];

  return {
    requests,
    models: {
      async generateContent(params) {
        requests.push(params);

        return {
          candidates: [{ finishReason: "STOP" }],
          usageMetadata,
          modelVersion: "gemini-3.8-flash",
          ...response,
        };
      },
    },
  };
}

const input = {
  pdf: new Uint8Array([37, 80, 68, 70]),
  arxivId: "2401.00001",
  title: "Nested Adapters",
  authors: ["A. Author"],
  knownTags: ["low-rank adaptation"],
};

test("Gemini is given the PDF, the same instructions and the brief's format", async () => {
  const client = createFakeClient({ text: JSON.stringify(createBrief()) });
  const result = await readPaperWithGemini(input, {
    client,
    model: "gemini-3.8-flash",
  });

  assert.equal(result.status, "completed");
  assert.equal(result.output.tldr, createBrief().tldr);
  // Tags are stored the way the library spells them.
  assert.deepEqual(result.output.tags, ["low-rank adaptation", "matryoshka"]);

  const [request] = client.requests;

  assert.equal(request.model, "gemini-3.8-flash");
  assert.deepEqual(request.contents[0].inlineData, {
    data: Buffer.from(input.pdf).toString("base64"),
    mimeType: "application/pdf",
  });
  assert.match(request.contents[1].text, /2401\.00001/);
  assert.equal(request.config.systemInstruction, READ_SYSTEM_PROMPT);
  assert.equal(request.config.responseMimeType, "application/json");
  assert.equal(request.config.responseJsonSchema.type, "object");
  assert.equal("$schema" in request.config.responseJsonSchema, false);
  assert.ok(request.config.responseJsonSchema.properties.tldr);
  assert.ok(request.config.abortSignal instanceof AbortSignal);
});

test("the run records what Gemini used, thinking included", async () => {
  const client = createFakeClient({ text: JSON.stringify(createBrief()) });
  const { run } = await readPaperWithGemini(input, {
    client,
    model: "gemini-3.8-flash",
  });

  assert.equal(run.model, "gemini-3.8-flash");
  assert.equal(run.stopReason, "STOP");
  assert.deepEqual(run.usage, {
    inputTokens: 40_000,
    outputTokens: 2_000,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
  });
  assert.match(run.promptText, /2401\.00001/);
});

test("an answer wrapped in a code fence is still read", async () => {
  const client = createFakeClient({
    text: `\`\`\`json\n${JSON.stringify(createBrief())}\n\`\`\``,
  });
  const result = await readPaperWithGemini(input, { client });

  assert.equal(result.status, "completed");
});

test("a blocked prompt is a refusal, not an error", async () => {
  const client = createFakeClient({
    candidates: [],
    promptFeedback: {
      blockReason: "PROHIBITED_CONTENT",
      blockReasonMessage: "Blocked.",
    },
    text: undefined,
  });
  const result = await readPaperWithGemini(input, { client });

  assert.equal(result.status, "refused");
  assert.equal(result.category, "PROHIBITED_CONTENT");
  assert.equal(result.explanation, "Blocked.");
  assert.equal(result.run.stopReason, "PROHIBITED_CONTENT");
});

test("an answer stopped for safety is a refusal", async () => {
  const client = createFakeClient({
    candidates: [{ finishReason: "SAFETY" }],
    text: undefined,
  });
  const result = await readPaperWithGemini(input, { client });

  assert.equal(result.status, "refused");
  assert.equal(result.category, "SAFETY");
});

test("an answer that ran out of room can be asked for again", async () => {
  const client = createFakeClient({
    candidates: [{ finishReason: "MAX_TOKENS" }],
    text: '{"tldr": "Cut o',
  });

  await assert.rejects(
    readPaperWithGemini(input, { client }),
    (error) =>
      error instanceof ExternalRequestError &&
      error.retryable &&
      /ran out of room/.test(error.message),
  );
});

test("an answer in the wrong shape is rejected", async () => {
  for (const text of [undefined, "not json", JSON.stringify({ tldr: "Only this." })]) {
    await assert.rejects(
      readPaperWithGemini(input, { client: createFakeClient({ text }) }),
      (error) => error instanceof ExternalRequestError,
    );
  }
});
