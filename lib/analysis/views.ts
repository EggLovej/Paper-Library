import { formatModelName } from "../model-names.ts";
import type { Brief } from "./schema.ts";

// What a reader can switch between for one paper: the brief of every model
// that analysed it and, for older papers, the summary from before briefs.

// Every summary from before briefs existed was written by this model.
export const EARLIER_SUMMARY_MODEL = "gemini-2.5-flash";
export const EARLIER_SUMMARY_KEY = "earlier-summary";

export type AnalysisView =
  | {
      kind: "brief";
      key: string;
      label: string;
      model: string | null;
      brief: Brief;
    }
  | {
      kind: "summary";
      key: typeof EARLIER_SUMMARY_KEY;
      label: string;
      model: string | null;
    };

type PaperWithAnalyses = {
  brief?: Brief | null;
  processing_model?: string | null;
  other_analyses?: Array<{ model: string; brief: Brief }> | null;
  summary_overview?: string | null;
};

// The primary analysis first, then the other models' in the order given, then
// the earlier summary. That summary counts as replaced once its own model has
// written a brief.
export function listAnalysisViews(paper: PaperWithAnalyses): AnalysisView[] {
  const views: AnalysisView[] = [];

  if (paper.brief) {
    views.push({
      kind: "brief",
      key: paper.processing_model ?? "primary",
      label: formatModelName(paper.processing_model),
      model: paper.processing_model ?? null,
      brief: paper.brief,
    });

    for (const analysis of paper.other_analyses ?? []) {
      if (!views.some((view) => view.key === analysis.model)) {
        views.push({
          kind: "brief",
          key: analysis.model,
          label: formatModelName(analysis.model),
          model: analysis.model,
          brief: analysis.brief,
        });
      }
    }
  }

  if (!paper.summary_overview) {
    return views;
  }

  if (views.length === 0) {
    // Nothing but the summary: the paper still names the model that wrote it.
    return [
      {
        kind: "summary",
        key: EARLIER_SUMMARY_KEY,
        label: formatModelName(paper.processing_model),
        model: paper.processing_model ?? null,
      },
    ];
  }

  if (!views.some((view) => view.model === EARLIER_SUMMARY_MODEL)) {
    views.push({
      kind: "summary",
      key: EARLIER_SUMMARY_KEY,
      label: "Earlier summary",
      model: EARLIER_SUMMARY_MODEL,
    });
  }

  return views;
}

// Whether having this model analyse the paper replaces something the reader
// can see now, or adds to it.
export function analysisReplaces(paper: PaperWithAnalyses, model: string) {
  return listAnalysisViews(paper).some((view) => view.model === model);
}
