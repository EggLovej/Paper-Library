import { getErrorMessage } from "./errors.ts";
import { ExternalRequestError } from "./external-request.ts";

type ErrorWithStatus = {
  status?: unknown;
  statusCode?: unknown;
  code?: unknown;
};

export class PermanentPaperProcessingError extends Error {
  readonly retryable = false;
}

export class RetryablePaperProcessingError extends Error {
  readonly retryable = true;
}

// The model declined to read the paper. Trying again would get the same
// answer, and the paper is marked as refused instead of failed.
export class PaperRefusedError extends PermanentPaperProcessingError {}

function getNumericStatus(error: unknown) {
  if (!error || typeof error !== "object") {
    return null;
  }

  const candidate = error as ErrorWithStatus;
  const status = candidate.status ?? candidate.statusCode ?? candidate.code;
  const numericStatus =
    typeof status === "string" && /^\d{3}$/.test(status)
      ? Number(status)
      : status;

  return typeof numericStatus === "number" ? numericStatus : null;
}

export function classifyPaperProcessingError(error: unknown) {
  const message = getErrorMessage(error, "Unknown processing error.");

  if (
    error instanceof PermanentPaperProcessingError ||
    error instanceof RetryablePaperProcessingError
  ) {
    return { message, retryable: error.retryable };
  }

  if (error instanceof ExternalRequestError) {
    return { message, retryable: error.retryable };
  }

  const status = getNumericStatus(error);

  if (status !== null) {
    if (status === 408 || status === 425 || status === 429 || status >= 500) {
      return { message, retryable: true };
    }

    if (status >= 400 && status < 500) {
      return { message, retryable: false };
    }
  }

  // Unknown network, model-output, and database failures are retried within the
  // bounded attempt budget instead of being discarded immediately.
  return { message, retryable: true };
}
