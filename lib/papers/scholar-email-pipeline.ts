import { getSanitizedErrorDiagnostic } from "../errors.ts";

type ScholarEmailPipelineResult<Submission, Processing> = {
  submissions: Submission[];
  papersQueued: number;
  processingResults: Processing[];
  processingError: string | null;
};

export async function runScholarEmailPaperPipeline<
  Submission extends { status: string },
  Processing,
>({
  paperUrls,
  autoProcessLimit,
  submitPaper,
  processJobs,
}: {
  paperUrls: string[];
  autoProcessLimit: number;
  submitPaper: (paperUrl: string) => Promise<Submission>;
  processJobs: (limit: number) => Promise<Processing[]>;
}): Promise<ScholarEmailPipelineResult<Submission, Processing>> {
  const submissions = await Promise.all(paperUrls.map(submitPaper));

  const papersQueued = submissions.filter(
    (result) =>
      result.status === "accepted" || result.status === "already_exists",
  ).length;
  let processingResults: Processing[] = [];
  let processingError: string | null = null;

  if (autoProcessLimit > 0) {
    try {
      processingResults = await processJobs(autoProcessLimit);
    } catch (error) {
      processingError = getSanitizedErrorDiagnostic(
        error,
        "The queued papers could not be summarized automatically.",
      ).message;
    }
  }

  return {
    submissions,
    papersQueued,
    processingResults,
    processingError,
  };
}
