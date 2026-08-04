type PaperProcessingFailureDisposition =
  | {
      outcome: "retry";
      nextRunAfter: string;
    }
  | {
      outcome: "failed";
      reason: "permanent_error" | "attempts_exhausted";
    };

const RETRY_DELAYS_MS = [
  2 * 60_000,
  60 * 60_000,
  24 * 60 * 60_000,
];

export function getPaperProcessingFailureDisposition({
  attempts,
  maxAttempts,
  retryable,
  nowMs = Date.now(),
}: {
  attempts: number;
  maxAttempts: number;
  retryable: boolean;
  nowMs?: number;
}): PaperProcessingFailureDisposition {
  if (!retryable) {
    return { outcome: "failed", reason: "permanent_error" };
  }

  if (attempts >= maxAttempts) {
    return { outcome: "failed", reason: "attempts_exhausted" };
  }

  const retryDelayMs =
    RETRY_DELAYS_MS[attempts - 1] ??
    RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1];

  return {
    outcome: "retry",
    nextRunAfter: new Date(nowMs + retryDelayMs).toISOString(),
  };
}
