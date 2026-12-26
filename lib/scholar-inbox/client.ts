import {
  ExternalRequestError,
  decodeExternalText,
  externalStatusError,
  fetchExternalResource,
  invalidExternalResponseError,
} from "../external-request.ts";
import {
  SCHOLAR_INBOX_API_URL,
  cookieHeaderFromResponse,
  scholarInboxHeaders,
} from "./session.ts";

// What the app asks of Scholar Inbox when a verdict goes back to it: which
// paper is meant, and to rate it. Everything else in this folder works
// against this interface, so the way of reaching Scholar Inbox can change
// without the rest noticing.

// A thumbs-up, a thumbs-down, or no rating.
export type ScholarInboxRating = -1 | 0 | 1;

export type PaperToFind = {
  arxivId: string;
  title: string | null;
  // What the digest link called the paper: its number at Scholar Inbox, or
  // the file name Scholar Inbox keeps it under. Empty for a paper that was
  // added by hand.
  sourcePaperId: string | null;
};

export type ScholarInboxClient = {
  // The paper's number at Scholar Inbox when the paper's own reference
  // already gives it, so that nothing has to be asked. Null otherwise.
  knownPaperId(paper: PaperToFind): string | null;
  // Asks Scholar Inbox for the paper's number. Null when Scholar Inbox does
  // not know the paper.
  findPaperId(paper: PaperToFind): Promise<string | null>;
  sendRating(scholarPaperId: string, rating: ScholarInboxRating): Promise<void>;
};

// Scholar Inbox did not accept the login key. Trying again cannot help, and
// every further try is one more failed login on the owner's account.
export class ScholarInboxLoginError extends ExternalRequestError {
  constructor(status = 401) {
    super({
      service: "scholar_inbox",
      code: "UPSTREAM_CLIENT_ERROR",
      message: "Scholar Inbox did not accept the login key.",
      retryable: false,
      status,
    });
    this.name = "ScholarInboxLoginError";
  }
}

const REQUEST_LIMITS = {
  service: "scholar_inbox",
  timeoutMs: 15_000,
  maxBytes: 20 * 1024 * 1024,
  // The status says what went wrong, so it is read here.
  allowHttpError: true,
} as const;

// How many search results are looked through for the paper.
const SEARCH_RESULTS = 10;

type JsonObject = Record<string, unknown>;

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeArxivId(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/^arxiv:/, "")
    .replace(/v\d+$/, "");
}

// Titles are compared without case, punctuation and spacing, which differ
// between arXiv and Scholar Inbox for the same paper.
export function normalizeTitle(value: string) {
  return value
    .normalize("NFKD")
    // An accent is a mark of its own after this; it is dropped, not turned
    // into a gap inside the word.
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function toPaperNumber(value: unknown) {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return String(value);
  }

  if (typeof value === "string" && /^[1-9]\d*$/.test(value.trim())) {
    return value.trim();
  }

  return null;
}

function arxivIdOf(paper: JsonObject) {
  const value = paper.arxiv_id;

  return typeof value === "string" && value.trim() !== ""
    ? normalizeArxivId(value)
    : null;
}

// The number of the search result that is this paper: the one with the same
// arXiv id, otherwise one with exactly the same title and no other arXiv id.
export function pickSearchResult(results: unknown, paper: PaperToFind) {
  if (!Array.isArray(results)) {
    return null;
  }

  const wantedArxivId = normalizeArxivId(paper.arxivId);
  const wantedTitle = paper.title ? normalizeTitle(paper.title) : "";
  const candidates = results.filter(isJsonObject);

  for (const candidate of candidates) {
    if (arxivIdOf(candidate) === wantedArxivId) {
      return toPaperNumber(candidate.paper_id);
    }
  }

  if (wantedTitle === "") {
    return null;
  }

  for (const candidate of candidates) {
    if (
      arxivIdOf(candidate) === null &&
      typeof candidate.title === "string" &&
      normalizeTitle(candidate.title) === wantedTitle
    ) {
      return toPaperNumber(candidate.paper_id);
    }
  }

  return null;
}

type Answer = {
  status: number;
  ok: boolean;
  // The parsed body, or undefined when it is not JSON.
  json: unknown;
  empty: boolean;
  html: boolean;
};

// Talks to Scholar Inbox the way its own website does, signed in with the
// key from a digest link. These addresses are not a published interface and
// can change; a change shows up as failed requests, which pause the sync.
export function createScholarInboxSessionClient(
  loginKey: string,
  options: { fetchImpl?: typeof fetch } = {},
): ScholarInboxClient {
  const limits = { ...REQUEST_LIMITS, fetchImpl: options.fetchImpl };
  let session: Promise<string> | null = null;

  async function signIn() {
    const resource = await fetchExternalResource(
      `${SCHOLAR_INBOX_API_URL}/login/${encodeURIComponent(loginKey)}/`,
      { redirect: "follow", headers: scholarInboxHeaders() },
      limits,
    );
    const { response } = resource;

    if (response.status === 401 || response.status === 403) {
      throw new ScholarInboxLoginError(response.status);
    }

    if (!response.ok) {
      throw externalStatusError("scholar_inbox", response.status);
    }

    const cookies = cookieHeaderFromResponse(response);

    if (cookies === "") {
      // An answer without a session: the key is not one Scholar Inbox knows.
      throw new ScholarInboxLoginError();
    }

    return cookies;
  }

  // One login serves all requests of a client. A failed one is not kept.
  function getSession() {
    session ??= signIn().catch((error: unknown) => {
      session = null;
      throw error;
    });

    return session;
  }

  async function call(
    path: string,
    init: { method: "GET" } | { method: "POST"; body: unknown },
  ): Promise<Answer> {
    const cookies = await getSession();
    const resource = await fetchExternalResource(
      `${SCHOLAR_INBOX_API_URL}${path}`,
      init.method === "POST"
        ? {
            method: "POST",
            redirect: "follow",
            headers: scholarInboxHeaders({
              Cookie: cookies,
              "Content-Type": "application/json",
            }),
            body: JSON.stringify(init.body),
          }
        : {
            method: "GET",
            redirect: "follow",
            headers: scholarInboxHeaders({ Cookie: cookies }),
          },
      limits,
    );
    const { response } = resource;

    if (response.status === 401 || response.status === 403) {
      throw new ScholarInboxLoginError(response.status);
    }

    const text = decodeExternalText(resource).trim();
    let json: unknown;

    try {
      json = text === "" ? undefined : (JSON.parse(text) as unknown);
    } catch {
      json = undefined;
    }

    return {
      status: response.status,
      ok: response.ok,
      json,
      empty: text === "",
      html:
        (response.headers.get("content-type") ?? "").includes("html") ||
        /^<(!doctype|html)/i.test(text),
    };
  }

  // A paper from a digest that is known by its file name.
  async function findByFileName(fileName: string, paper: PaperToFind) {
    const answer = await call(
      `/papers/${encodeURIComponent(fileName.replace(/\.pdf$/i, ""))}`,
      { method: "GET" },
    );

    if (answer.status === 404) {
      return null;
    }

    if (!answer.ok) {
      throw externalStatusError("scholar_inbox", answer.status);
    }

    if (!isJsonObject(answer.json)) {
      throw invalidExternalResponseError("scholar_inbox");
    }

    const details = isJsonObject(answer.json.paper) ? answer.json.paper : {};
    const foundArxivId = arxivIdOf(details);

    // Never rate a paper that turns out to be a different one.
    if (
      answer.json.success === false ||
      (foundArxivId !== null && foundArxivId !== normalizeArxivId(paper.arxivId))
    ) {
      return null;
    }

    return (
      toPaperNumber(answer.json.paper_id) ?? toPaperNumber(details.paper_id)
    );
  }

  // A paper that was added by hand: Scholar Inbox is searched for its title.
  async function findBySearch(paper: PaperToFind) {
    const title = paper.title?.trim() ?? "";

    if (title === "") {
      return null;
    }

    const answer = await call("/search", {
      method: "POST",
      body: {
        mode: "text",
        q: title,
        p: 0,
        n_results: SEARCH_RESULTS,
        searchIn: ["title"],
        show: ["all"],
        orderBy: "query match",
        correct_search_prompt: false,
        include: ["papers"],
      },
    });

    if (!answer.ok) {
      throw externalStatusError("scholar_inbox", answer.status);
    }

    if (!isJsonObject(answer.json)) {
      throw invalidExternalResponseError("scholar_inbox");
    }

    return pickSearchResult(answer.json.digest_df, paper);
  }

  // A digest link that names the paper by a number names it by the number
  // Scholar Inbox rates it under.
  function knownPaperId(paper: PaperToFind) {
    const sourcePaperId = paper.sourcePaperId?.trim() ?? "";

    return /^\d+$/.test(sourcePaperId) ? sourcePaperId : null;
  }

  return {
    knownPaperId,

    async findPaperId(paper) {
      const known = knownPaperId(paper);

      if (known !== null) {
        return known;
      }

      const sourcePaperId = paper.sourcePaperId?.trim() ?? "";

      if (sourcePaperId !== "") {
        const found = await findByFileName(sourcePaperId, paper);

        if (found) {
          return found;
        }
      }

      return findBySearch(paper);
    },

    async sendRating(scholarPaperId, rating) {
      const answer = await call("/make_rating/", {
        method: "POST",
        body: { rating, id: scholarPaperId },
      });

      if (!answer.ok) {
        throw externalStatusError("scholar_inbox", answer.status);
      }

      // A page where an answer was expected means the request did not reach
      // the rating at all, for example because the session was not accepted.
      if (answer.html || (!answer.empty && answer.json === undefined)) {
        throw invalidExternalResponseError("scholar_inbox");
      }

      if (isJsonObject(answer.json) && answer.json.success === false) {
        throw new ExternalRequestError({
          service: "scholar_inbox",
          code: "UPSTREAM_CLIENT_ERROR",
          message: "Scholar Inbox did not accept the rating.",
          retryable: false,
        });
      }
    },
  };
}
