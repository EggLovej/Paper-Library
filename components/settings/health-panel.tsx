import Link from "next/link";

import { describeQueue, formatAgo } from "@/lib/health/describe";
import type { Health } from "@/lib/health/load";
import { NO_FILTERS, libraryHref } from "@/lib/library/papers";

// Whether papers are coming in and being read, in a few sentences.
export function HealthPanel({ health, now }: { health: Health; now: Date }) {
  const more = health.failedPaperCount - health.failedPapers.length;

  return (
    <section>
      <h2 className="text-lg font-medium">Health</h2>
      <ul className="mt-2 flex flex-col gap-1.5 text-[15px] leading-relaxed text-muted">
        <li>
          {describeQueue(health.queued, health.running)}
          {health.lastRunAt
            ? ` The queue last ran ${formatAgo(health.lastRunAt, now)}.`
            : ""}
        </li>
        <li>
          {health.lastDigest
            ? `The last digest email arrived ${formatAgo(health.lastDigest.at, now)}${
                health.lastDigest.failed ? " and could not be taken in" : ""
              }.`
            : "No digest email has arrived yet."}
          {health.failedDigests > 0
            ? ` ${health.failedDigests} ${
                health.failedDigests === 1 ? "digest" : "digests"
              } failed in the last 30 days.`
            : ""}
        </li>
        {health.failedPaperCount === 0 ? (
          <li>Every paper could be read.</li>
        ) : null}
      </ul>

      {health.failedPaperCount > 0 ? (
        <div className="mt-4 rounded-[14px] border border-ink p-4">
          <p className="text-[15px] leading-relaxed">
            {health.failedPaperCount}{" "}
            {health.failedPaperCount === 1 ? "paper" : "papers"} could not be
            read. Open one to try again.
          </p>
          <ul className="mt-2 flex flex-col gap-1 text-[15px]">
            {health.failedPapers.map((paper) => (
              <li key={paper.arxivId}>
                <Link
                  href={`/paper/${paper.arxivId}`}
                  className="underline underline-offset-4"
                >
                  {paper.title}
                </Link>
              </li>
            ))}
          </ul>
          {more > 0 ? (
            <Link
              href={libraryHref(NO_FILTERS, { status: "failed" })}
              className="mt-2 inline-block text-sm text-muted underline underline-offset-4 hover:text-ink"
            >
              And {more} more
            </Link>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
