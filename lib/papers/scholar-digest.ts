import { classifyPaperProcessingError } from "../paper-processing-errors.ts";
import { redactSensitiveText, redactSensitiveUrl } from "../redact.ts";

// How long a digest whose links fail for a possibly temporary reason keeps
// being retried (the Gmail script re-posts it on every run until the endpoint
// answers 2xx). After this window the digest is closed with its error recorded,
// so one stubborn link cannot be re-posted for weeks.
export const DIGEST_RETRY_WINDOW_MS = 24 * 60 * 60_000;

const MAX_STORED_ERROR_LENGTH = 1_000;

type SubmittedLinkResult = {
  status: "accepted" | "already_exists" | "invalid_url";
  error?: string;
};

export type DigestLinkOutcome<Result extends SubmittedLinkResult> =
  | (Result & { reference: string })
  | {
      status: "unresolved";
      reference: string;
      error: string;
      retryable: boolean;
    };

/**
 * Submits every link of one digest on its own. A link that cannot be added is
 * reported as `unresolved` instead of aborting the links after it.
 *
 * `reference` is the link with its login token removed; it is the only form of
 * the link that may be stored or returned.
 */
export async function submitDigestLinks<Result extends SubmittedLinkResult>(
  links: readonly string[],
  submit: (link: string) => Promise<Result>,
  {
    deadlineMs = Number.POSITIVE_INFINITY,
    now = Date.now,
  }: { deadlineMs?: number; now?: () => number } = {},
): Promise<Array<DigestLinkOutcome<Result>>> {
  const outcomes: Array<DigestLinkOutcome<Result>> = [];

  for (const link of links) {
    const reference = redactSensitiveUrl(link);

    // The request has a hard time limit. Links it cannot reach are left for
    // the next re-post instead of being cut off mid-flight.
    if (now() >= deadlineMs) {
      outcomes.push({
        status: "unresolved",
        reference,
        error: "Not attempted: the request ran out of time.",
        retryable: true,
      });
      continue;
    }

    try {
      outcomes.push({ ...(await submit(link)), reference });
    } catch (error) {
      const { message, retryable } = classifyPaperProcessingError(error);

      outcomes.push({
        status: "unresolved",
        reference,
        error: redactSensitiveText(message),
        retryable,
      });
    }
  }

  return outcomes;
}

type DigestIngestDecision = {
  messageStatus: "completed" | "failed";
  httpStatus: 200 | 503;
  papersQueued: number;
  linksUnresolved: number;
  error: string | null;
};

/**
 * Decides whether a digest is finished.
 *
 * - Links that can never be added (papers without an arXiv version) do not
 *   hold the digest back: it completes and the error names them.
 * - A link that failed for a possibly temporary reason keeps the digest open,
 *   so the next re-post tries again, but only within the retry window.
 */
export function decideDigestIngest(
  outcomes: ReadonlyArray<DigestLinkOutcome<SubmittedLinkResult>>,
  { firstSeenAtMs, nowMs }: { firstSeenAtMs: number; nowMs: number },
): DigestIngestDecision {
  const papersQueued = outcomes.filter(
    (outcome) =>
      outcome.status === "accepted" || outcome.status === "already_exists",
  ).length;
  const failures = outcomes.flatMap((outcome) => {
    if (outcome.status === "unresolved") {
      return [{ error: outcome.error, retryable: outcome.retryable }];
    }

    if (outcome.status === "invalid_url") {
      return [
        { error: outcome.error ?? "Unsupported paper link.", retryable: false },
      ];
    }

    return [];
  });

  if (failures.length === 0) {
    return {
      messageStatus: "completed",
      httpStatus: 200,
      papersQueued,
      linksUnresolved: 0,
      error: null,
    };
  }

  const withinRetryWindow = nowMs - firstSeenAtMs < DIGEST_RETRY_WINDOW_MS;
  const shouldRetry =
    withinRetryWindow && failures.some((failure) => failure.retryable);
  const distinctErrors = [...new Set(failures.map((failure) => failure.error))];
  const error =
    `${failures.length} of ${outcomes.length} links could not be added: ${distinctErrors.join(" | ")}`.slice(
      0,
      MAX_STORED_ERROR_LENGTH,
    );

  return {
    messageStatus: shouldRetry ? "failed" : "completed",
    httpStatus: shouldRetry ? 503 : 200,
    papersQueued,
    linksUnresolved: failures.length,
    error,
  };
}
