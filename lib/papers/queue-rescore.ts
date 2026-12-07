import { enqueuePaperProcessingJob } from "@/lib/jobs/paper-processing-jobs";
import type { SupabaseServerClient } from "@/lib/supabase/server";

const ENQUEUE_BATCH_SIZE = 10;

// After the interest profile changed: queues every paper that is still
// waiting for a verdict and was judged against an older profile, or not at
// all. Only the judgement runs again; no PDF is read a second time.
export async function queueRescoreForWaitingPapers(
  supabase: SupabaseServerClient,
  profileVersion: number,
) {
  const { data: papers, error } = await supabase
    .from("papers")
    .select("id, arxiv_id, relevance_profile_version")
    .eq("processing_status", "completed")
    .not("brief", "is", null)
    .is("rating", null);

  if (error) {
    throw new Error(error.message);
  }

  const stalePapers = (papers ?? []).filter(
    (paper) => paper.relevance_profile_version !== profileVersion,
  );
  let queued = 0;

  for (
    let start = 0;
    start < stalePapers.length;
    start += ENQUEUE_BATCH_SIZE
  ) {
    const results = await Promise.allSettled(
      stalePapers
        .slice(start, start + ENQUEUE_BATCH_SIZE)
        .map((paper) =>
          enqueuePaperProcessingJob(
            supabase,
            paper.id,
            paper.arxiv_id,
            "rescore",
          ),
        ),
    );

    // A paper that could not be queued keeps its older judgement; saving the
    // profile again picks it up.
    queued += results.filter((result) => result.status === "fulfilled").length;
  }

  return queued;
}
