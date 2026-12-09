export const EXTERNAL_REQUEST_ERROR_CODES = [
  "UPSTREAM_TIMEOUT",
  "UPSTREAM_CANCELLED",
  "UPSTREAM_RESPONSE_TOO_LARGE",
  "UPSTREAM_INVALID_CONTENT_TYPE",
  "UPSTREAM_CLIENT_ERROR",
  "UPSTREAM_SERVER_ERROR",
  "UPSTREAM_NETWORK_ERROR",
  "UPSTREAM_INVALID_RESPONSE",
] as const;

export type ExternalRequestErrorCode =
  (typeof EXTERNAL_REQUEST_ERROR_CODES)[number];

export type ExternalService =
  | "arxiv"
  | "scholar_inbox"
  | "gemini"
  | "anthropic"
  | "resend"
  | "telegram";

const SERVICE_LABELS: Record<ExternalService, string> = {
  arxiv: "arXiv",
  scholar_inbox: "Scholar Inbox",
  gemini: "Gemini",
  anthropic: "Claude",
  resend: "Resend",
  telegram: "Telegram",
};

type ExternalRequestErrorOptions = {
  service: ExternalService;
  code: ExternalRequestErrorCode;
  message: string;
  retryable: boolean;
  status?: number;
};

export class ExternalRequestError extends Error {
  readonly service: ExternalService;
  readonly code: ExternalRequestErrorCode;
  readonly retryable: boolean;
  readonly status?: number;

  constructor(options: ExternalRequestErrorOptions) {
    super(options.message);
    this.name = "ExternalRequestError";
    this.service = options.service;
    this.code = options.code;
    this.retryable = options.retryable;
    this.status = options.status;
  }
}

function getNumericStatus(error: unknown) {
  if (!error || typeof error !== "object") {
    return null;
  }

  const candidate = error as {
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
  };
  const value = candidate.status ?? candidate.statusCode ?? candidate.code;
  const status =
    typeof value === "string" && /^\d{3}$/.test(value)
      ? Number(value)
      : value;

  return typeof status === "number" && Number.isInteger(status)
    ? status
    : null;
}

function isRetryableStatus(status: number) {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

export function externalStatusError(
  service: ExternalService,
  status: number,
) {
  const retryable = isRetryableStatus(status);
  const label = SERVICE_LABELS[service];

  return new ExternalRequestError({
    service,
    code: retryable ? "UPSTREAM_SERVER_ERROR" : "UPSTREAM_CLIENT_ERROR",
    message: retryable
      ? `${label} is temporarily unavailable (HTTP ${status}).`
      : `${label} rejected the request (HTTP ${status}).`,
    retryable,
    status,
  });
}

export function invalidExternalResponseError(
  service: ExternalService,
  message?: string,
) {
  return new ExternalRequestError({
    service,
    code: "UPSTREAM_INVALID_RESPONSE",
    message:
      message ?? `${SERVICE_LABELS[service]} returned an invalid response.`,
    retryable: true,
  });
}

export function toExternalRequestError(
  service: ExternalService,
  error: unknown,
) {
  if (error instanceof ExternalRequestError) {
    return error;
  }

  const status = getNumericStatus(error);

  if (status !== null) {
    return externalStatusError(service, status);
  }

  return new ExternalRequestError({
    service,
    code: "UPSTREAM_NETWORK_ERROR",
    message: `${SERVICE_LABELS[service]} could not be reached.`,
    retryable: true,
  });
}

type ExternalOperationOptions = {
  timeoutMs: number;
  signal?: AbortSignal | null;
};

export async function runExternalOperation<T>(
  service: ExternalService,
  options: ExternalOperationOptions,
  operation: (signal: AbortSignal) => Promise<T>,
) {
  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) {
    throw new TypeError("External request timeout must be a positive number.");
  }

  const controller = new AbortController();
  let deadlineError: ExternalRequestError | null = null;
  let rejectCancellation: ((error: ExternalRequestError) => void) | null = null;

  const cancellation = new Promise<never>((_resolve, reject) => {
    rejectCancellation = reject;
  });
  const cancel = (error: ExternalRequestError) => {
    if (deadlineError) {
      return;
    }

    deadlineError = error;
    controller.abort(error);
    rejectCancellation?.(error);
  };
  const timeout = setTimeout(() => {
    cancel(
      new ExternalRequestError({
        service,
        code: "UPSTREAM_TIMEOUT",
        message: `${SERVICE_LABELS[service]} request timed out.`,
        retryable: true,
      }),
    );
  }, options.timeoutMs);
  const onAbort = () => {
    cancel(
      new ExternalRequestError({
        service,
        code: "UPSTREAM_CANCELLED",
        message: `${SERVICE_LABELS[service]} request was cancelled.`,
        retryable: true,
      }),
    );
  };

  if (options.signal?.aborted) {
    onAbort();
  } else {
    options.signal?.addEventListener("abort", onAbort, { once: true });
  }

  try {
    return await Promise.race([
      Promise.resolve().then(() => operation(controller.signal)),
      cancellation,
    ]);
  } catch (error) {
    if (deadlineError) {
      throw deadlineError;
    }

    throw toExternalRequestError(service, error);
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", onAbort);
  }
}

type FetchExternalResourceOptions = ExternalOperationOptions & {
  service: ExternalService;
  maxBytes: number;
  allowedContentTypes?: readonly string[];
  allowHttpError?: boolean;
  fetchImpl?: typeof fetch;
};

export type ExternalResource = {
  response: Response;
  body: Uint8Array;
};

function normalizedContentType(response: Response) {
  return response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() ?? null;
}

async function readBoundedBody(
  response: Response,
  options: Pick<
    FetchExternalResourceOptions,
    "service" | "maxBytes" | "allowedContentTypes"
  >,
) {
  if (!Number.isInteger(options.maxBytes) || options.maxBytes <= 0) {
    throw new TypeError("External response size limit must be a positive integer.");
  }

  if (options.allowedContentTypes?.length) {
    const actualContentType = normalizedContentType(response);
    const allowed = options.allowedContentTypes.some(
      (contentType) => contentType.toLowerCase() === actualContentType,
    );

    if (!allowed) {
      await response.body?.cancel();
      throw new ExternalRequestError({
        service: options.service,
        code: "UPSTREAM_INVALID_CONTENT_TYPE",
        message: `${SERVICE_LABELS[options.service]} returned an unsupported content type.`,
        retryable: false,
        status: response.status,
      });
    }
  }

  const contentLength = response.headers.get("content-length");
  const declaredBytes = contentLength && /^\d+$/.test(contentLength)
    ? Number(contentLength)
    : null;

  if (declaredBytes !== null && declaredBytes > options.maxBytes) {
    await response.body?.cancel();
    throw new ExternalRequestError({
      service: options.service,
      code: "UPSTREAM_RESPONSE_TOO_LARGE",
      message: `${SERVICE_LABELS[options.service]} response exceeded the allowed size.`,
      retryable: false,
      status: response.status,
    });
  }

  if (!response.body) {
    return new Uint8Array();
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;

  while (true) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    receivedBytes += value.byteLength;

    if (receivedBytes > options.maxBytes) {
      await reader.cancel();
      throw new ExternalRequestError({
        service: options.service,
        code: "UPSTREAM_RESPONSE_TOO_LARGE",
        message: `${SERVICE_LABELS[options.service]} response exceeded the allowed size.`,
        retryable: false,
        status: response.status,
      });
    }

    chunks.push(value);
  }

  const body = new Uint8Array(receivedBytes);
  let offset = 0;

  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return body;
}

export async function fetchExternalResource(
  input: string | URL,
  init: RequestInit,
  options: FetchExternalResourceOptions,
): Promise<ExternalResource> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const parentSignal = options.signal ?? init.signal;

  return runExternalOperation(
    options.service,
    { timeoutMs: options.timeoutMs, signal: parentSignal },
    async (signal) => {
      const response = await fetchImpl(input, { ...init, signal });

      if (!options.allowHttpError && !response.ok) {
        await response.body?.cancel();
        throw externalStatusError(options.service, response.status);
      }

      const body = await readBoundedBody(response, options);

      return { response, body };
    },
  );
}

export function decodeExternalText(resource: ExternalResource) {
  return new TextDecoder().decode(resource.body);
}
