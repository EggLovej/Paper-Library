import { findArxivUrlInText, normalizeArxivUrl } from "./arxiv.ts";
import {
  decodeExternalText,
  ExternalRequestError,
  fetchExternalResource,
  invalidExternalResponseError,
} from "./external-request.ts";
import { redactSensitiveText, redactSensitiveUrl } from "./redact.ts";

export const SCHOLAR_INBOX_TIMEOUT_MS = 15_000;
export const SCHOLAR_INBOX_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
export const SCHOLAR_INBOX_MAX_JSON_DEPTH = 24;
export const SCHOLAR_INBOX_MAX_JSON_NODES = 10_000;

type ScholarInboxPaperLink = {
  url: URL;
  shaKey: string;
  paperId: string;
  date: string | null;
};

type ResolvedScholarInboxPaper = {
  source: "scholar_inbox";
  sourcePaperId: string;
  arxivId: string;
  absUrl: string;
  pdfUrl: string;
};

export function parseScholarInboxUrl(rawUrl: string): ScholarInboxPaperLink | null {
  let url: URL;

  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }

  if (
    url.hostname !== "scholar-inbox.com" &&
    url.hostname !== "www.scholar-inbox.com"
  ) {
    return null;
  }

  const shaKey = url.searchParams.get("sha_key");
  const paperId = url.searchParams.get("paper_id");

  if (!shaKey || !paperId) {
    return null;
  }

  return { url, shaKey, paperId, date: url.searchParams.get("date") };
}

function htmlDecode(text: string) {
  return text
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">");
}

function describeScholarInboxResponse(html: string) {
  const lowerHtml = html.toLowerCase();

  if (lowerHtml.includes("login")) {
    return "The fetched page looked like a login page.";
  }

  if (lowerHtml.includes("<script") && lowerHtml.includes("__next")) {
    return "The fetched page looked like a client-rendered app shell.";
  }

  if (lowerHtml.includes("paper_id")) {
    return "The fetched page contained Scholar Inbox paper data, but no recognizable arXiv URL or arXiv ID.";
  }

  return "The fetched page did not contain a recognizable arXiv URL or arXiv ID.";
}

async function fetchScholarInboxPaperPage(
  rawUrl: string,
  signal?: AbortSignal,
) {
  const parsed = parseScholarInboxUrl(rawUrl);

  if (!parsed) {
    return null;
  }

  const resource = await fetchExternalResource(
    parsed.url,
    {
      redirect: "follow",
      headers: {
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36 PaperLibrary/0.1",
      },
    },
    {
      service: "scholar_inbox",
      timeoutMs: SCHOLAR_INBOX_TIMEOUT_MS,
      signal,
      maxBytes: SCHOLAR_INBOX_MAX_RESPONSE_BYTES,
    },
  );
  const { response } = resource;
  const rawBody = decodeExternalText(resource);
  const decodedBody = htmlDecode(rawBody);

  return {
    paperId: parsed.paperId,
    status: response.status,
    ok: response.ok,
    finalUrl: redactSensitiveUrl(response.url),
    contentType: response.headers.get("content-type"),
    body: redactSensitiveText(decodedBody, [
      parsed.url.searchParams.get("sha_key") ?? "",
    ]),
  };
}

function cookieHeaderFromResponse(response: Response) {
  const headers = response.headers as Headers & {
    getSetCookie?: () => string[];
  };
  const setCookie =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : response.headers.get("set-cookie")?.split(/,(?=[^;,]+=)/) ?? [];

  return setCookie.map((cookie) => cookie.split(";")[0]).join("; ");
}

function scholarInboxHeaders(extraHeaders: Record<string, string> = {}) {
  return {
    Accept: "application/json, text/plain, */*",
    Origin: "https://www.scholar-inbox.com",
    Referer: "https://www.scholar-inbox.com/",
    "User-Agent": "PaperLibrary/0.1",
    "X-Client-Fingerprint": "paper-library-server",
    ...extraHeaders,
  };
}

async function fetchScholarInboxApiDataFromUrl(
  rawUrl: string,
  signal?: AbortSignal,
) {
  const parsed = parseScholarInboxUrl(rawUrl);

  if (!parsed) {
    return null;
  }

  const loginResource = await fetchExternalResource(
    `https://api.scholar-inbox.com/api/login/${encodeURIComponent(
      parsed.shaKey,
    )}/`,
    {
      redirect: "follow",
      headers: scholarInboxHeaders(),
    },
    {
      service: "scholar_inbox",
      timeoutMs: SCHOLAR_INBOX_TIMEOUT_MS,
      signal,
      maxBytes: SCHOLAR_INBOX_MAX_RESPONSE_BYTES,
      allowHttpError: true,
    },
  );
  const { response: loginResponse } = loginResource;
  const cookie = cookieHeaderFromResponse(loginResponse);
  const isCacheFileName =
    parsed.paperId.endsWith(".pdf") || !/^\d+$/.test(parsed.paperId);
  const apiUrl = isCacheFileName
    ? new URL(
        `https://api.scholar-inbox.com/api/papers/${encodeURIComponent(
          parsed.paperId.replace(/\.pdf$/i, ""),
        )}`,
      )
    : new URL("https://api.scholar-inbox.com/api/");

  if (!isCacheFileName) {
    if (parsed.date) {
      apiUrl.searchParams.set("date", parsed.date);
    }

    apiUrl.searchParams.set("paper_id", parsed.paperId);
  }

  const paperResource = await fetchExternalResource(
    apiUrl,
    {
      redirect: "follow",
      headers: scholarInboxHeaders(cookie ? { Cookie: cookie } : {}),
    },
    {
      service: "scholar_inbox",
      timeoutMs: SCHOLAR_INBOX_TIMEOUT_MS,
      signal,
      maxBytes: SCHOLAR_INBOX_MAX_RESPONSE_BYTES,
      allowHttpError: true,
    },
  );
  const { response: paperResponse } = paperResource;
  const body = decodeExternalText(paperResource);

  return {
    loginStatus: loginResponse.status,
    paperStatus: paperResponse.status,
    endpoint: isCacheFileName ? "paper_detail" : "digest",
    ok: loginResponse.ok && paperResponse.ok,
    contentType: paperResponse.headers.get("content-type"),
    body: redactSensitiveText(body, [parsed.shaKey]),
  };
}

type JsonObject = Record<string, unknown>;

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getStringField(object: JsonObject, keys: string[]) {
  for (const key of keys) {
    const value = object[key];

    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }

  return null;
}

function matchesPaperId(object: JsonObject, paperId: string) {
  const candidateIds = [
    object.paper_id,
    object.id,
    object.paperId,
    object.cache_file_name,
  ];

  return candidateIds.some((candidateId) => {
    if (typeof candidateId !== "string" && typeof candidateId !== "number") {
      return false;
    }

    const normalizedCandidateId = String(candidateId).replace(/\.pdf$/i, "");
    const normalizedPaperId = paperId.replace(/\.pdf$/i, "");

    return normalizedCandidateId === normalizedPaperId;
  });
}

function scholarInboxComplexityError() {
  return new ExternalRequestError({
    service: "scholar_inbox",
    code: "UPSTREAM_RESPONSE_TOO_LARGE",
    message: "Scholar Inbox response exceeded the allowed complexity.",
    retryable: false,
  });
}

export function findScholarInboxPaperObjectById(
  value: unknown,
  paperId: string,
  limits: { maxDepth?: number; maxNodes?: number } = {},
): JsonObject | null {
  const maxDepth = limits.maxDepth ?? SCHOLAR_INBOX_MAX_JSON_DEPTH;
  const maxNodes = limits.maxNodes ?? SCHOLAR_INBOX_MAX_JSON_NODES;
  const stack: Array<{ value: unknown; depth: number }> = [
    { value, depth: 0 },
  ];
  let visitedNodes = 0;

  while (stack.length > 0) {
    const current = stack.pop()!;
    visitedNodes += 1;

    if (visitedNodes > maxNodes || current.depth > maxDepth) {
      throw scholarInboxComplexityError();
    }

    if (isJsonObject(current.value) && matchesPaperId(current.value, paperId)) {
      return current.value;
    }

    const children = Array.isArray(current.value)
      ? current.value
      : isJsonObject(current.value)
        ? Object.values(current.value)
        : [];

    if (visitedNodes + stack.length + children.length > maxNodes) {
      throw scholarInboxComplexityError();
    }

    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push({ value: children[index], depth: current.depth + 1 });
    }
  }

  return null;
}

function findArxivUrlInPaperObject(paper: JsonObject) {
  const arxivId = getStringField(paper, ["arxiv_id", "arxivId"]);

  if (arxivId) {
    return `https://arxiv.org/abs/${arxivId}`;
  }

  const directUrl = getStringField(paper, [
    "arxiv_url",
    "arxivUrl",
    "url",
    "paper_link",
    "pdf_url",
    "html_link",
  ]);

  if (directUrl) {
    const arxivUrl = findArxivUrlInText(directUrl);

    if (arxivUrl) {
      return arxivUrl;
    }
  }

  return findArxivUrlInText(JSON.stringify(paper));
}

function findArxivUrlInApiBody(apiBody: string, paperId: string) {
  let parsedJson: unknown;

  try {
    parsedJson = JSON.parse(apiBody) as unknown;
  } catch {
    return findArxivUrlInText(apiBody);
  }

  const selectedPaper = findScholarInboxPaperObjectById(parsedJson, paperId);

  if (selectedPaper) {
    return findArxivUrlInPaperObject(selectedPaper);
  }

  return findArxivUrlInText(apiBody);
}

export async function resolveScholarInboxPaperUrl(
  rawUrl: string,
  options: { signal?: AbortSignal } = {},
) {
  const parsed = parseScholarInboxUrl(rawUrl);

  if (!parsed) {
    return null;
  }

  const apiData = await fetchScholarInboxApiDataFromUrl(rawUrl, options.signal);

  if (apiData?.ok) {
    const apiArxivUrl = findArxivUrlInApiBody(apiData.body, parsed.paperId);

    if (apiArxivUrl) {
      const normalized = normalizeArxivUrl(apiArxivUrl);

      if (!normalized) {
        throw invalidExternalResponseError(
          "scholar_inbox",
          "Scholar Inbox API contained an unsupported arXiv link.",
        );
      }

      return {
        source: "scholar_inbox",
        sourcePaperId: parsed.paperId,
        ...normalized,
      } satisfies ResolvedScholarInboxPaper;
    }
  }

  const page = await fetchScholarInboxPaperPage(rawUrl, options.signal);

  if (!page) {
    return null;
  }

  const arxivUrl = findArxivUrlInText(page.body);

  if (!arxivUrl) {
    const apiStatus = apiData
      ? ` API login status: ${apiData.loginStatus}. API paper status: ${apiData.paperStatus}.`
      : "";

    throw invalidExternalResponseError(
      "scholar_inbox",
      `Scholar Inbox paper page could not be resolved. ${describeScholarInboxResponse(
        page.body,
      )}${apiStatus} Final URL: ${page.finalUrl}`,
    );
  }

  const normalized = normalizeArxivUrl(arxivUrl);

  if (!normalized) {
    throw invalidExternalResponseError(
      "scholar_inbox",
      "Scholar Inbox page contained an unsupported arXiv link.",
    );
  }

  return {
    source: "scholar_inbox",
    sourcePaperId: page.paperId,
    ...normalized,
  } satisfies ResolvedScholarInboxPaper;
}
