import assert from "node:assert/strict";
import test from "node:test";

import {
  ApiRequestError,
  requestJson,
} from "../components/paper-library/api-client.ts";

test("JSON requests preserve endpoint contracts and successful payloads", async () => {
  const calls = [];
  const result = await requestJson(
    "/api/papers/paper-1",
    { method: "PATCH", body: "{}" },
    "The paper could not be updated.",
    async (input, init) => {
      calls.push({ input, init });
      return Response.json({ paper: { id: "paper-1" } });
    },
  );

  assert.deepEqual(result, { paper: { id: "paper-1" } });
  assert.equal(calls[0].input, "/api/papers/paper-1");
  assert.equal(calls[0].init.method, "PATCH");
});

test("JSON requests expose safe API errors and HTTP status", async () => {
  await assert.rejects(
    () =>
      requestJson(
        "/api/projects",
        undefined,
        "Saved projects could not be loaded.",
        async () =>
          Response.json(
            { error: "Curator mode is required." },
            { status: 401 },
          ),
      ),
    (error) => {
      assert.ok(error instanceof ApiRequestError);
      assert.equal(error.message, "Curator mode is required.");
      assert.equal(error.status, 401);
      return true;
    },
  );
});

test("JSON requests use endpoint fallbacks for invalid and unreachable responses", async () => {
  await assert.rejects(
    () =>
      requestJson(
        "/api/activity",
        undefined,
        "Activity could not be loaded.",
        async () => new Response("not json", { status: 502 }),
      ),
    (error) => {
      assert.equal(error.message, "Activity could not be loaded.");
      assert.equal(error.status, 502);
      return true;
    },
  );

  await assert.rejects(
    () =>
      requestJson(
        "/api/activity",
        undefined,
        "Activity could not be loaded.",
        async () => {
          throw new Error("private network detail");
        },
      ),
    (error) => {
      assert.equal(error.message, "Activity could not be loaded.");
      assert.equal(error.status, null);
      return true;
    },
  );
});
