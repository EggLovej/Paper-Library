import type { Json } from "../supabase/database.types.ts";
import type { SupabaseServerClient } from "../supabase/server.ts";
import type { AnalysisRun } from "./claude.ts";

// One row per model call, with what it cost. The log is for looking back; a
// row that cannot be written must never fail the work it describes.

type RecordedPaper = {
  paperId: string;
  arxivId: string;
};

type RecordedOutcome =
  | {
      status: "completed" | "refused";
      run: AnalysisRun;
      output?: Json;
      error?: string;
    }
  | {
      // The call threw before an answer arrived, so only what was sent is known.
      status: "failed";
      error: string;
      model: string;
      promptVersion: string;
      promptText: string;
      latencyMs: number;
    };

export async function recordAnalysisRun(
  supabase: SupabaseServerClient,
  paper: RecordedPaper,
  step: "read" | "score",
  outcome: RecordedOutcome,
) {
  const run = outcome.status === "failed" ? null : outcome.run;
  const { error } = await supabase.from("paper_generation_runs").insert({
    paper_id: paper.paperId,
    arxiv_id: paper.arxivId,
    step,
    status: outcome.status,
    model: run?.model ?? (outcome.status === "failed" ? outcome.model : ""),
    prompt_version:
      run?.promptVersion ??
      (outcome.status === "failed" ? outcome.promptVersion : ""),
    prompt_text:
      run?.promptText ??
      (outcome.status === "failed" ? outcome.promptText : ""),
    latency_ms:
      run?.latencyMs ?? (outcome.status === "failed" ? outcome.latencyMs : null),
    output: outcome.status === "failed" ? null : (outcome.output ?? null),
    error: outcome.error ?? null,
    stop_reason: run?.stopReason ?? null,
    input_tokens: run?.usage.inputTokens ?? null,
    output_tokens: run?.usage.outputTokens ?? null,
    cache_read_input_tokens: run?.usage.cacheReadInputTokens ?? null,
    cache_creation_input_tokens: run?.usage.cacheCreationInputTokens ?? null,
  });

  if (error) {
    console.error("Model run could not be recorded", {
      paperId: paper.paperId,
      step,
      error: error.message,
    });
  }
}
