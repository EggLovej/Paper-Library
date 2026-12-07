import assert from "node:assert/strict";
import test from "node:test";

import {
  fetchArxivMetadata,
  parseArxivFeed,
} from "../lib/arxiv-metadata.ts";

function entry({ id, title, authors = [], summary = "An abstract." }) {
  return `<entry>
    <id>http://arxiv.org/abs/${id}</id>
    <published>2026-05-08T17:59:01Z</published>
    <title>${title}</title>
    <summary>${summary}</summary>
    ${authors.map((name) => `<author><name>${name}</name></author>`).join("\n")}
    <arxiv:primary_category xmlns:arxiv="http://arxiv.org/schemas/atom" term="cs.CL" scheme="http://arxiv.org/schemas/atom"/>
  </entry>`;
}

function feed(...entries) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>ArXiv Query</title>
  <id>http://arxiv.org/api/abc</id>
  ${entries.join("\n")}
</feed>`;
}

test("an arXiv answer is read into title, authors and abstract", () => {
  const papers = parseArxivFeed(
    feed(
      entry({
        id: "2605.07850v2",
        title: "MatryoshkaLoRA: Nested\n  Adapters &amp; Ranks",
        authors: ["Ada Lovelace", "Zo&#xEB; M&#252;ller"],
        summary: "  We show that\n rank &lt; 8 is enough.  ",
      }),
    ),
  );

  assert.deepEqual(papers.get("2605.07850"), {
    arxivId: "2605.07850",
    title: "MatryoshkaLoRA: Nested Adapters & Ranks",
    authors: ["Ada Lovelace", "Zoë Müller"],
    abstract: "We show that rank < 8 is enough.",
    publishedAt: "2026-05-08T17:59:01Z",
    primaryCategory: "cs.CL",
  });
});

test("entries arXiv could not resolve are left out", () => {
  const papers = parseArxivFeed(
    feed(
      `<entry><id>http://arxiv.org/api/errors#incorrect_id_format_for_1</id><title>Error</title><summary>incorrect id format</summary></entry>`,
      entry({ id: "2506.02153v1", title: "Small Language Models" }),
    ),
  );

  assert.deepEqual([...papers.keys()], ["2506.02153"]);
  assert.equal(parseArxivFeed("<feed></feed>").size, 0);
});

test("several papers are looked up with one request", async () => {
  const requestedUrls = [];
  const fetchImpl = async (url) => {
    requestedUrls.push(String(url));

    return new Response(
      feed(
        entry({ id: "2605.07850v1", title: "First" }),
        entry({ id: "2506.02153v3", title: "Second" }),
      ),
      { headers: { "Content-Type": "application/atom+xml" } },
    );
  };

  const papers = await fetchArxivMetadata(
    ["2605.07850", "2506.02153", "2605.07850"],
    { fetchImpl },
  );

  assert.equal(requestedUrls.length, 1);
  assert.match(
    requestedUrls[0],
    /id_list=2605\.07850,2506\.02153&max_results=2$/,
  );
  assert.equal(papers.get("2605.07850")?.title, "First");
  assert.equal(papers.get("2506.02153")?.title, "Second");
});

test("no request is made when there is nothing to look up", async () => {
  const papers = await fetchArxivMetadata([], {
    fetchImpl: async () => {
      throw new Error("should not be called");
    },
  });

  assert.equal(papers.size, 0);
});
