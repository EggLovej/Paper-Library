import { after } from "next/server";

import { missingSupabaseResponse } from "@/lib/api/responses";
import { requireAdminRequest } from "@/lib/auth/admin";
import { runPaperWorker } from "@/lib/jobs/paper-processing-jobs";
import { queuePaperForProcessing } from "@/lib/papers/queue-paper-processing";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
// Queueing answers at once; the time is for reading the paper afterwards.
export const maxDuration = 300;

export async function POST(
  request: Request,
  context: RouteContext<"/api/papers/[id]/reprocess">,
) {
  const startedAtMs = Date.now();
  const unauthorized = requireAdminRequest(request);

  if (unauthorized) {
    return unauthorized;
  }

  const { id } = await context.params;
  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  const response = await queuePaperForProcessing({
    mode: "reprocess",
    paperId: id,
    request,
    supabase,
  });

  if (response.status === 202) {
    after(() =>
      runPaperWorker(supabase, {
        source: "app",
        startedAtMs,
        maxDurationSeconds: maxDuration,
      }),
    );
  }

  return response;
}
