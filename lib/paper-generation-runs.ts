import type { PaperSummary } from "./paper-summary-prompt";
import type { SupabaseServerClient } from "./supabase/server";

type PaperGenerationRunStatus = "completed" | "failed";

type RecordPaperGenerationRunInput = {
  paperId: string;
  arxivId: string;
  model: string;
  promptVersion: string;
  promptText: string;
  status: PaperGenerationRunStatus;
  output?: PaperSummary | null;
  latencyMs?: number | null;
  error?: string | null;
};

export async function recordPaperGenerationRun(
  supabase: SupabaseServerClient,
  input: RecordPaperGenerationRunInput,
) {
  try {
    const { data, error } = await supabase
      .from("paper_generation_runs")
      .insert({
        paper_id: input.paperId,
        arxiv_id: input.arxivId,
        model: input.model,
        prompt_version: input.promptVersion,
        prompt_text: input.promptText,
        output: input.output ?? null,
        latency_ms: input.latencyMs ?? null,
        status: input.status,
        error: input.error ?? null,
      })
      .select("id")
      .single<{ id: string }>();

    if (error) {
      console.warn("Paper generation run could not be recorded", {
        paperId: input.paperId,
        arxivId: input.arxivId,
        status: input.status,
        error: error.message,
      });

      return { ok: false as const, runId: null, error: error.message };
    }

    return { ok: true as const, runId: data.id, error: null };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown generation log error.";

    console.warn("Paper generation run could not be recorded", {
      paperId: input.paperId,
      arxivId: input.arxivId,
      status: input.status,
      error: message,
    });

    return { ok: false as const, runId: null, error: message };
  }
}
