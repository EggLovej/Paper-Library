import { after } from "next/server";

import {
  findAnalysisModel,
  getDefaultAnalysisModel,
} from "@/lib/analysis/models";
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
  // The body is optional: without a model, the default one reads.
  const body = (await request.json().catch(() => null)) as {
    model?: unknown;
  } | null;
  const requested = body?.model ?? getDefaultAnalysisModel();
  const model =
    typeof requested === "string" ? findAnalysisModel(requested) : null;

  if (!model) {
    return Response.json(
      { error: "That model is not on offer." },
      { status: 400 },
    );
  }

  if (!model.available) {
    return Response.json(
      { error: `${model.label} cannot be used: its API key is not set.` },
      { status: 400 },
    );
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return missingSupabaseResponse();
  }

  const response = await queuePaperForProcessing({
    mode: "reprocess",
    model: model.id,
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
