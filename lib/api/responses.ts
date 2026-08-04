import { getSanitizedErrorDiagnostic } from "../errors.ts";
import { ExternalRequestError } from "../external-request.ts";

type SafeApiErrorOptions = {
  context: string;
  fallbackCode: string;
  fallbackMessage: string;
  fallbackStatus?: number;
  upstreamMessage?: string;
};

export function logServerError(context: string, error: unknown) {
  console.error(`[api] ${context}`, getSanitizedErrorDiagnostic(error));
}

export function getSafeApiError(
  error: unknown,
  options: SafeApiErrorOptions,
) {
  logServerError(options.context, error);

  if (error instanceof ExternalRequestError) {
    const status = error.code === "UPSTREAM_TIMEOUT" ? 504 : 502;
    const message =
      options.upstreamMessage ??
      (error.code === "UPSTREAM_TIMEOUT"
        ? "An upstream service timed out. Please try again."
        : error.code === "UPSTREAM_RESPONSE_TOO_LARGE"
          ? "An upstream response exceeded the allowed size."
          : error.code === "UPSTREAM_INVALID_CONTENT_TYPE" ||
              error.code === "UPSTREAM_INVALID_RESPONSE"
            ? "An upstream service returned an invalid response."
            : "An upstream service is temporarily unavailable. Please try again.");

    return {
      body: { error: message, code: error.code },
      status,
    };
  }

  return {
    body: {
      error: options.fallbackMessage,
      code: options.fallbackCode,
    },
    status: options.fallbackStatus ?? 500,
  };
}

export function safeApiErrorResponse(
  error: unknown,
  options: SafeApiErrorOptions,
) {
  const safeError = getSafeApiError(error, options);

  return Response.json(safeError.body, { status: safeError.status });
}

export function missingSupabaseResponse() {
  logServerError(
    "Supabase client was unavailable.",
    new Error("Supabase environment configuration is missing."),
  );

  return Response.json(
    {
      error: "Service unavailable.",
      code: "SERVICE_UNAVAILABLE",
    },
    { status: 503 },
  );
}

export function invalidJsonResponse() {
  return Response.json(
    { error: "Request body must be valid JSON.", code: "INVALID_JSON" },
    { status: 400 },
  );
}

export function getNonEmptyString(value: unknown) {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}
