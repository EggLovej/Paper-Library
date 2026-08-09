import assert from "node:assert/strict";
import test from "node:test";

import {
  signRatingAction,
  verifyRatingActionToken,
} from "../lib/rating-action-tokens.ts";

const PAPER_ID = "12000000-0000-0000-0000-000000000099";
const NONCE = "42000000-0000-4000-8000-000000000099";
const NOW_MS = Date.parse("2026-08-04T12:00:00.000Z");

function withActionSecret(run) {
  const previous = process.env.EMAIL_ACTION_SECRET;
  process.env.EMAIL_ACTION_SECRET = "test-email-action-secret";

  try {
    return run();
  } finally {
    if (previous === undefined) {
      delete process.env.EMAIL_ACTION_SECRET;
    } else {
      process.env.EMAIL_ACTION_SECRET = previous;
    }
  }
}

test("rating action tokens bind paper, rating, nonce, and expiry", () => {
  withActionSecret(() => {
    const token = signRatingAction(PAPER_ID, "interested", {
      nowMs: NOW_MS,
      expiresInSeconds: 60,
      nonce: NONCE,
    });

    assert.deepEqual(
      verifyRatingActionToken({
        paperId: PAPER_ID,
        rating: "interested",
        token,
        nowMs: NOW_MS + 30_000,
      }),
      {
        valid: true,
        nonce: NONCE,
        expiresAt: "2026-08-04T12:01:00.000Z",
      },
    );
    assert.deepEqual(
      verifyRatingActionToken({
        paperId: PAPER_ID,
        rating: "maybe",
        token,
        nowMs: NOW_MS,
      }),
      { valid: false, reason: "invalid" },
    );
  });
});

test("expired and malformed rating tokens are rejected", () => {
  withActionSecret(() => {
    const token = signRatingAction(PAPER_ID, "interested", {
      nowMs: NOW_MS,
      expiresInSeconds: 60,
      nonce: NONCE,
    });

    assert.deepEqual(
      verifyRatingActionToken({
        paperId: PAPER_ID,
        rating: "interested",
        token,
        nowMs: NOW_MS + 60_000,
      }),
      { valid: false, reason: "expired" },
    );
    assert.deepEqual(
      verifyRatingActionToken({
        paperId: PAPER_ID,
        rating: "interested",
        token: `${token}tampered`,
        nowMs: NOW_MS,
      }),
      { valid: false, reason: "invalid" },
    );
  });
});

test("rating actions never fall back to unrelated application secrets", () => {
  const previous = {
    action: process.env.EMAIL_ACTION_SECRET,
    cron: process.env.CRON_SECRET,
    supabase: process.env.SUPABASE_SECRET_KEY,
  };
  delete process.env.EMAIL_ACTION_SECRET;
  process.env.CRON_SECRET = "must-not-be-used";
  process.env.SUPABASE_SECRET_KEY = "must-not-be-used-either";

  try {
    assert.throws(
      () => signRatingAction(PAPER_ID, "interested"),
      /EMAIL_ACTION_SECRET/,
    );
    assert.deepEqual(
      verifyRatingActionToken({
        paperId: PAPER_ID,
        rating: "interested",
        token: "v1.1.42000000-0000-4000-8000-000000000099.invalid",
      }),
      { valid: false, reason: "not_configured" },
    );
  } finally {
    for (const [name, value] of [
      ["EMAIL_ACTION_SECRET", previous.action],
      ["CRON_SECRET", previous.cron],
      ["SUPABASE_SECRET_KEY", previous.supabase],
    ]) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  }
});
