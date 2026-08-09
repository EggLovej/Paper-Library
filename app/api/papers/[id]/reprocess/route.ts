import { createQueuePaperProcessingRoute } from "@/lib/papers/queue-paper-processing";

export const runtime = "nodejs";

export const POST = createQueuePaperProcessingRoute("reprocess");
