import { decodeExternalText, fetchExternalResource } from "./external-request.ts";

// Title, authors and abstract come from arXiv itself instead of being
// transcribed from the PDF by a model.

export type ArxivMetadata = {
  arxivId: string;
  title: string;
  authors: string[];
  abstract: string;
  publishedAt: string | null;
  primaryCategory: string | null;
};

const ARXIV_API_URL = "https://export.arxiv.org/api/query";
const ARXIV_API_TIMEOUT_MS = 15_000;
const ARXIV_API_MAX_BYTES = 4 * 1024 * 1024;
// arXiv asks for one request at a time and returns at most this many entries
// comfortably in one answer.
const MAX_IDS_PER_REQUEST = 50;

const XML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function decodeXmlText(value: string) {
  return value
    .replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (match, entity: string) => {
      if (entity.startsWith("#x") || entity.startsWith("#X")) {
        return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
      }

      if (entity.startsWith("#")) {
        return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
      }

      return XML_ENTITIES[entity.toLowerCase()] ?? match;
    })
    .replace(/\s+/g, " ")
    .trim();
}

function readElement(xml: string, name: string) {
  const match = xml.match(
    new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`),
  );

  return match ? decodeXmlText(match[1]) : null;
}

function readAttribute(xml: string, element: string, attribute: string) {
  const match = xml.match(
    new RegExp(`<${element}\\s[^>]*?${attribute}="([^"]*)"`),
  );

  return match ? decodeXmlText(match[1]) : null;
}

export function parseArxivFeed(xml: string) {
  const papers = new Map<string, ArxivMetadata>();

  for (const [, entry] of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const idUrl = readElement(entry, "id");
    const arxivId = idUrl?.match(
      /arxiv\.org\/abs\/([0-9]{4}\.[0-9]{4,5})(?:v[0-9]+)?$/,
    )?.[1];
    const title = readElement(entry, "title");

    // An id arXiv does not know comes back as an entry without a usable id.
    if (!arxivId || !title) {
      continue;
    }

    const authors = [...entry.matchAll(/<author>([\s\S]*?)<\/author>/g)]
      .map(([, author]) => readElement(author, "name"))
      .filter((name): name is string => Boolean(name));

    papers.set(arxivId, {
      arxivId,
      title,
      authors,
      abstract: readElement(entry, "summary") ?? "",
      publishedAt: readElement(entry, "published"),
      primaryCategory: readAttribute(entry, "arxiv:primary_category", "term"),
    });
  }

  return papers;
}

type FetchArxivMetadataOptions = {
  fetchImpl?: typeof fetch;
};

// Looks up several papers in as few requests as possible. Papers arXiv does
// not return are simply missing from the result.
export async function fetchArxivMetadata(
  arxivIds: readonly string[],
  options: FetchArxivMetadataOptions = {},
) {
  const papers = new Map<string, ArxivMetadata>();
  const uniqueIds = [...new Set(arxivIds)];

  for (let start = 0; start < uniqueIds.length; start += MAX_IDS_PER_REQUEST) {
    const ids = uniqueIds.slice(start, start + MAX_IDS_PER_REQUEST);
    const url = `${ARXIV_API_URL}?id_list=${ids.join(",")}&max_results=${ids.length}`;
    const resource = await fetchExternalResource(
      url,
      { headers: { Accept: "application/atom+xml" } },
      {
        service: "arxiv",
        timeoutMs: ARXIV_API_TIMEOUT_MS,
        maxBytes: ARXIV_API_MAX_BYTES,
        fetchImpl: options.fetchImpl,
      },
    );

    for (const [arxivId, paper] of parseArxivFeed(
      decodeExternalText(resource),
    )) {
      papers.set(arxivId, paper);
    }
  }

  return papers;
}
