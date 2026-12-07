import { redactSensitiveText } from "./redact.ts";

export function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

type SanitizedErrorDiagnostic = {
  name: string;
  message: string;
  code?: string | number;
  status?: number;
  retryable?: boolean;
};

export function getSanitizedErrorDiagnostic(
  error: unknown,
  fallback = "Unknown error.",
): SanitizedErrorDiagnostic {
  if (!error || typeof error !== "object") {
    return {
      name: "UnknownError",
      message: redactSensitiveText(
        error == null ? fallback : String(error),
      ).slice(0, 1_000),
    };
  }

  const candidate = error as {
    name?: unknown;
    message?: unknown;
    code?: unknown;
    status?: unknown;
    retryable?: unknown;
  };
  const diagnostic: SanitizedErrorDiagnostic = {
    name: typeof candidate.name === "string" ? candidate.name : "Error",
    message: redactSensitiveText(
      typeof candidate.message === "string"
        ? candidate.message
        : fallback,
    ).slice(0, 1_000),
  };

  if (
    typeof candidate.code === "string" ||
    typeof candidate.code === "number"
  ) {
    diagnostic.code = candidate.code;
  }

  if (typeof candidate.status === "number") {
    diagnostic.status = candidate.status;
  }

  if (typeof candidate.retryable === "boolean") {
    diagnostic.retryable = candidate.retryable;
  }

  return diagnostic;
}
