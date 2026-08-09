export class ApiRequestError extends Error {
  readonly status: number | null;

  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
  }
}

export async function requestJson<T>(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  fallbackMessage: string,
  fetcher: typeof fetch = fetch,
) {
  let response: Response;

  try {
    response = await fetcher(input, init);
  } catch {
    throw new ApiRequestError(fallbackMessage);
  }

  let result: unknown;

  try {
    result = await response.json();
  } catch {
    throw new ApiRequestError(fallbackMessage, response.status);
  }

  if (!response.ok) {
    const message =
      result && typeof result === "object" && "error" in result
        ? (result as { error?: unknown }).error
        : null;

    throw new ApiRequestError(
      typeof message === "string" && message ? message : fallbackMessage,
      response.status,
    );
  }

  return result as T;
}
