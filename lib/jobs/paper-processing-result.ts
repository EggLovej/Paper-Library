export type PaperProcessingJobResult = {
  jobId: string;
  paperId: string;
  arxivId: string;
  status: string;
  nextRunAfter?: string;
  error?: string;
  errorCode?: string;
  generationRunId?: string;
  reportEmailStatus?: string;
};

export function getPublicPaperProcessingResult(
  result: PaperProcessingJobResult,
) {
  if (!result.error) {
    return result;
  }

  const publicResult = { ...result };
  delete publicResult.error;

  return {
    ...publicResult,
    error: "Paper processing did not complete.",
    errorCode: result.errorCode ?? "PAPER_PROCESSING_FAILED",
  };
}
