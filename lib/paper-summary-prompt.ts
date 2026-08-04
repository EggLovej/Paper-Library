import summaryConfig from "../config/paper-summary.json" with { type: "json" };

export type PaperSummary = {
  title: string | null;
  authors: string[];
  abstract: string | null;
  overview: string;
  overview_easy: string;
  overview_caveman: string;
  main_contributions: string;
  main_contributions_easy: string;
  main_contributions_caveman: string;
  prior_work_delta: string;
  prior_work_delta_easy: string;
  prior_work_delta_caveman: string;
  project_ideas: string[];
};

export const PAPER_SUMMARY_PROMPT_VERSION = summaryConfig.version;
export const PAPER_SUMMARY_PROMPT_TEXT = summaryConfig.promptText;
export const PAPER_SUMMARY_RESPONSE_SCHEMA = summaryConfig.responseSchema;
