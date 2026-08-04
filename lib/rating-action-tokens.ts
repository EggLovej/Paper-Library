import { createHmac, randomUUID, timingSafeEqual } from "crypto";

import { isPaperRating, type PaperRating } from "./paper-ratings.ts";

const RATING_ACTION_TOKEN_VERSION = "v1";
export const RATING_ACTION_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;

type SignRatingActionOptions = {
  nowMs?: number;
  expiresInSeconds?: number;
  nonce?: string;
};

export type RatingActionVerification =
  | {
      valid: true;
      nonce: string;
      expiresAt: string;
    }
  | {
      valid: false;
      reason: "invalid" | "expired" | "not_configured";
    };

function getRatingActionSecret() {
  return process.env.EMAIL_ACTION_SECRET ?? null;
}

function getPayload(
  paperId: string,
  rating: PaperRating,
  expiresAtSeconds: number,
  nonce: string,
) {
  return [
    RATING_ACTION_TOKEN_VERSION,
    paperId,
    rating,
    expiresAtSeconds,
    nonce,
  ].join(":");
}

function getSignature(secret: string, payload: string) {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

function signaturesMatch(expected: string, actual: string) {
  const expectedBuffer = Buffer.from(expected);
  const actualBuffer = Buffer.from(actual);

  return (
    expectedBuffer.length === actualBuffer.length &&
    timingSafeEqual(expectedBuffer, actualBuffer)
  );
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

export function signRatingAction(
  paperId: string,
  rating: PaperRating,
  options: SignRatingActionOptions = {},
) {
  const secret = getRatingActionSecret();

  if (!secret) {
    throw new Error(
      "Rating actions are not configured. Add EMAIL_ACTION_SECRET to .env.local.",
    );
  }

  const nowMs = options.nowMs ?? Date.now();
  const expiresInSeconds =
    options.expiresInSeconds ?? RATING_ACTION_TOKEN_TTL_SECONDS;
  const expiresAtSeconds = Math.floor(nowMs / 1000) + expiresInSeconds;
  const nonce = options.nonce ?? randomUUID();

  if (!Number.isSafeInteger(expiresAtSeconds) || expiresInSeconds <= 0) {
    throw new Error("Rating action expiry must be a positive duration.");
  }

  if (!isUuid(nonce)) {
    throw new Error("Rating action nonce must be a UUID.");
  }

  const payload = getPayload(paperId, rating, expiresAtSeconds, nonce);
  const signature = getSignature(secret, payload);

  return [
    RATING_ACTION_TOKEN_VERSION,
    expiresAtSeconds,
    nonce,
    signature,
  ].join(".");
}

export function verifyRatingActionToken({
  paperId,
  rating,
  token,
  nowMs = Date.now(),
}: {
  paperId: string;
  rating: unknown;
  token: string | null;
  nowMs?: number;
}): RatingActionVerification {
  if (!token || !isPaperRating(rating)) {
    return { valid: false, reason: "invalid" };
  }

  const secret = getRatingActionSecret();

  if (!secret) {
    return { valid: false, reason: "not_configured" };
  }

  const parts = token.split(".");

  if (parts.length !== 4) {
    return { valid: false, reason: "invalid" };
  }

  const [version, expiresAtValue, nonce, signature] = parts;
  const expiresAtSeconds = Number(expiresAtValue);

  if (
    version !== RATING_ACTION_TOKEN_VERSION ||
    !Number.isSafeInteger(expiresAtSeconds) ||
    expiresAtSeconds <= 0 ||
    !isUuid(nonce) ||
    !signature
  ) {
    return { valid: false, reason: "invalid" };
  }

  const payload = getPayload(paperId, rating, expiresAtSeconds, nonce);
  const expectedSignature = getSignature(secret, payload);

  if (!signaturesMatch(expectedSignature, signature)) {
    return { valid: false, reason: "invalid" };
  }

  if (expiresAtSeconds <= Math.floor(nowMs / 1000)) {
    return { valid: false, reason: "expired" };
  }

  return {
    valid: true,
    nonce,
    expiresAt: new Date(expiresAtSeconds * 1000).toISOString(),
  };
}
