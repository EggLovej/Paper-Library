import assert from "node:assert/strict";
import test from "node:test";

import {
  PaginationInputError,
  decodePageCursor,
  encodePageCursor,
  getBoundedSearchParameter,
  parsePageSize,
} from "../lib/api/pagination.ts";

test("page size parsing applies stable defaults and bounds", () => {
  assert.equal(parsePageSize(null), 50);
  assert.equal(parsePageSize("1"), 1);
  assert.equal(parsePageSize("100"), 100);
  assert.throws(() => parsePageSize("0"), PaginationInputError);
  assert.throws(() => parsePageSize("101"), PaginationInputError);
  assert.throws(() => parsePageSize("5.5"), PaginationInputError);
});

test("page cursors round-trip and reject malformed input", () => {
  const cursor = {
    createdAt: "2026-08-04T10:00:00.000Z",
    id: "12000000-0000-4000-8000-000000000001",
  };

  assert.deepEqual(decodePageCursor(encodePageCursor(cursor)), cursor);
  assert.equal(decodePageCursor(null), null);
  assert.throws(() => decodePageCursor("not-a-cursor"), PaginationInputError);
  assert.throws(
    () =>
      decodePageCursor(
        Buffer.from(
          JSON.stringify({ createdAt: "nope", id: "also-nope" }),
        ).toString("base64url"),
      ),
    PaginationInputError,
  );
});

test("search parameters are trimmed and bounded", () => {
  const params = new URLSearchParams({
    q: "  paper title  ",
    empty: "   ",
    long: "x".repeat(11),
  });

  assert.equal(getBoundedSearchParameter(params, "q"), "paper title");
  assert.equal(getBoundedSearchParameter(params, "empty"), null);
  assert.equal(getBoundedSearchParameter(params, "missing"), null);
  assert.throws(
    () => getBoundedSearchParameter(params, "long", 10),
    PaginationInputError,
  );
});
