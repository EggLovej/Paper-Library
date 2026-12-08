import assert from "node:assert/strict";
import test from "node:test";

import {
  findAnalysisModel,
  getDefaultAnalysisModel,
  getProviderOfModel,
  listAnalysisModels,
} from "../lib/analysis/models.ts";
import {
  EARLIER_SUMMARY_KEY,
  analysisReplaces,
  listAnalysisViews,
} from "../lib/analysis/views.ts";

const brief = (tldr) => ({
  tldr,
  paper_type: "method",
  claims: [],
  method: "Method.",
  caveats: [],
  novelty: "Novelty.",
  links: [],
  tags: [],
  reading_guide: "Guide.",
});

test("Claude reads new papers unless the provider says gemini", () => {
  assert.equal(getDefaultAnalysisModel({}), "claude-opus-5-5");
  assert.equal(
    getDefaultAnalysisModel({ ANALYSIS_PROVIDER: "claude" }),
    "claude-opus-5-5",
  );
  assert.equal(
    getDefaultAnalysisModel({ ANALYSIS_PROVIDER: "gemini" }),
    "gemini-3.8-flash",
  );
  assert.equal(
    getDefaultAnalysisModel({ CLAUDE_MODEL: "claude-sonnet-5-5" }),
    "claude-sonnet-5-5",
  );
});

test("the provider of a model follows from its name", () => {
  assert.equal(getProviderOfModel("claude-opus-5-5"), "claude");
  assert.equal(getProviderOfModel("gemini-3.8-flash"), "gemini");
  assert.equal(getProviderOfModel("gpt-4"), null);
});

test("a model is usable only when its provider has a key", () => {
  const models = listAnalysisModels({ ANTHROPIC_API_KEY: "key" });

  assert.deepEqual(
    models.map((model) => [model.id, model.available, model.isDefault]),
    [
      ["claude-opus-5-5", true, true],
      ["gemini-3.8-flash", false, false],
    ],
  );
  assert.equal(models[0].label, "Claude Opus 5.5");
  assert.equal(models[1].label, "Gemini 3.8 Flash");

  const withGemini = listAnalysisModels({ GOOGLE_API_KEY: "key" });

  assert.deepEqual(
    withGemini.map((model) => model.available),
    [false, true],
  );
});

test("a model named in the environment is offered once, and first", () => {
  const models = listAnalysisModels({
    ANALYSIS_PROVIDER: "gemini",
    GEMINI_MODEL: "gemini-4-hydrogen",
  });

  assert.deepEqual(
    models.map((model) => [model.id, model.isDefault]),
    [
      ["claude-opus-5-5", false],
      ["gemini-4-hydrogen", true],
      ["gemini-3.8-flash", false],
    ],
  );
});

test("a model that is not on offer is not found", () => {
  assert.equal(findAnalysisModel("gpt-4", {}), null);
  assert.equal(findAnalysisModel("gemini-3.8-flash", {})?.provider, "gemini");
});

test("the Gemini models Google has retired are no longer on offer", () => {
  const env = { GOOGLE_API_KEY: "key" };

  assert.equal(findAnalysisModel("gemini-2.5-flash", env), null);
  assert.equal(findAnalysisModel("gemini-2.5-pro", env), null);
});

test("a paper with one brief has one thing to show", () => {
  const views = listAnalysisViews({
    brief: brief("Claude"),
    processing_model: "claude-opus-5-5",
    other_analyses: [],
  });

  assert.deepEqual(
    views.map((view) => [view.kind, view.key, view.label]),
    [["brief", "claude-opus-5-5", "Claude Opus 5.5"]],
  );
});

test("the primary analysis comes first, then the other models", () => {
  const paper = {
    brief: brief("Claude"),
    processing_model: "claude-opus-5-5",
    other_analyses: [
      { model: "gemini-2.5-flash", brief: brief("Gemini") },
      // The primary analysis is not listed a second time.
      { model: "claude-opus-5-5", brief: brief("Claude again") },
    ],
  };
  const views = listAnalysisViews(paper);

  assert.deepEqual(
    views.map((view) => view.key),
    ["claude-opus-5-5", "gemini-2.5-flash"],
  );
  assert.equal(views[1].brief.tldr, "Gemini");
  assert.equal(analysisReplaces(paper, "claude-opus-5-5"), true);
  assert.equal(analysisReplaces(paper, "gemini-2.5-flash"), true);
  assert.equal(analysisReplaces(paper, "gemini-3.8-flash"), false);
});

test("a paper from before briefs shows its summary under its model", () => {
  const paper = {
    brief: null,
    processing_model: "gemini-2.5-flash",
    summary_overview: "An older summary.",
  };

  assert.deepEqual(
    listAnalysisViews(paper).map((view) => [view.kind, view.key, view.label]),
    [["summary", EARLIER_SUMMARY_KEY, "Gemini 2.5 Flash"]],
  );
  // The same model again replaces the summary; another one adds to it.
  assert.equal(analysisReplaces(paper, "gemini-2.5-flash"), true);
  assert.equal(analysisReplaces(paper, "claude-opus-5-5"), false);
});

test("the earlier summary stays until its own model has written a brief", () => {
  const withClaude = {
    brief: brief("Claude"),
    processing_model: "claude-opus-5-5",
    summary_overview: "An older summary.",
    other_analyses: [],
  };

  assert.deepEqual(
    listAnalysisViews(withClaude).map((view) => view.label),
    ["Claude Opus 5.5", "Earlier summary"],
  );
  assert.equal(analysisReplaces(withClaude, "gemini-2.5-flash"), true);

  // Another Gemini model is another model: the summary stays.
  assert.deepEqual(
    listAnalysisViews({
      ...withClaude,
      other_analyses: [{ model: "gemini-3.8-flash", brief: brief("New") }],
    }).map((view) => view.label),
    ["Claude Opus 5.5", "Gemini 3.8 Flash", "Earlier summary"],
  );

  assert.deepEqual(
    listAnalysisViews({
      ...withClaude,
      other_analyses: [{ model: "gemini-2.5-flash", brief: brief("Flash") }],
    }).map((view) => view.label),
    ["Claude Opus 5.5", "Gemini 2.5 Flash"],
  );
});

test("a paper that was never read has nothing to show", () => {
  assert.deepEqual(listAnalysisViews({ processing_model: null }), []);
});
