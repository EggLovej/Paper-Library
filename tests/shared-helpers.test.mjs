import assert from "node:assert/strict";
import test from "node:test";

import { isBearerTokenAuthorized } from "../lib/auth/admin.ts";
import { getErrorMessage } from "../lib/errors.ts";
import {
  getMetadataBoolean,
  getMetadataNumber,
  getMetadataString,
} from "../lib/metadata.ts";
import { getSingleRelation } from "../lib/supabase/server.ts";

test("Bearer authorization requires an exact token", () => {
  assert.equal(
    isBearerTokenAuthorized(
      new Request("https://example.com", {
        headers: { authorization: "Bearer secret" },
      }),
      "secret",
    ),
    true,
  );
  assert.equal(
    isBearerTokenAuthorized(
      new Request("https://example.com", {
        headers: { authorization: "Bearer other" },
      }),
      "secret",
    ),
    false,
  );
  assert.equal(
    isBearerTokenAuthorized(
      new Request("https://example.com", {
        headers: { authorization: "secret" },
      }),
      "secret",
    ),
    false,
  );
});

test("shared value helpers preserve their previous normalization", () => {
  const relation = { id: "paper-1" };

  assert.equal(getSingleRelation([relation]), relation);
  assert.equal(getSingleRelation(relation), relation);
  assert.equal(getSingleRelation([]), null);
  assert.equal(getSingleRelation(null), null);

  const metadata = { label: "paper", attempts: 2, retryable: true };
  assert.equal(getMetadataString(metadata, "label"), "paper");
  assert.equal(getMetadataNumber(metadata, "attempts"), 2);
  assert.equal(getMetadataBoolean(metadata, "retryable"), true);
  assert.equal(getMetadataString(metadata, "attempts"), null);

  assert.equal(getErrorMessage(new Error("specific"), "fallback"), "specific");
  assert.equal(getErrorMessage("unknown", "fallback"), "fallback");
});
