import type { OwnerStatus } from "@/lib/library/papers";

import { Pill } from "./pill";

// Where a paper stands for the owner, in one word. Saved carries the
// highlight, a paper that waits for a decision is outlined, and everything
// that needs no attention is grey.

export const STATUS_NAMES: Record<OwnerStatus, string> = {
  waiting: "Waiting",
  saved: "Saved",
  skipped: "Skipped",
  later: "Later",
  in_progress: "Being read",
  failed: "Failed",
};

const TONES: Record<OwnerStatus, "mark" | "outline" | "grey"> = {
  waiting: "outline",
  saved: "mark",
  skipped: "grey",
  later: "grey",
  in_progress: "grey",
  failed: "outline",
};

export function StatusPill({ status }: { status: OwnerStatus }) {
  return <Pill tone={TONES[status]}>{STATUS_NAMES[status]}</Pill>;
}
