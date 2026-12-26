"use client";

import { useState } from "react";

import type { ScholarInboxSyncMode } from "@/lib/scholar-inbox/config";
import { describePaperSync, describeRating } from "@/lib/scholar-inbox/status";
import type { SyncOverview } from "@/lib/scholar-inbox/store";

type Overview = SyncOverview & {
  mode: ScholarInboxSyncMode;
  loginKeySet: boolean;
  // Whether this copy of the app works through the queue itself.
  runsHere: boolean;
};

type Activity =
  | { status: "idle" }
  | { status: "working" }
  | { status: "done"; message: string }
  | { status: "error"; message: string };

type SyncAction =
  | { action: "send_unsent" }
  | { action: "resume" }
  | { action: "retry"; paperId: string };

const BUTTON_CLASSES =
  "min-h-10 rounded-md px-4 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-60";
const QUIET_BUTTON_CLASSES = `${BUTTON_CLASSES} border border-[var(--desk-border)] bg-[var(--desk-surface)] text-[var(--desk-ink)] hover:bg-[var(--desk-surface-2)]`;

const MODE_TEXT: Record<ScholarInboxSyncMode, string> = {
  off: "Off. Nothing is sent to Scholar Inbox and nothing is looked up there.",
  dry_run:
    "Dry run. Each verdict is recorded here as what would be sent, ten minutes after you give it. No rating at Scholar Inbox is changed.",
  on: "On. Save becomes a thumbs-up and Skip a thumbs-down at Scholar Inbox, ten minutes after you decide. Taking a verdict back removes the rating.",
};

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

// How verdicts go back to Scholar Inbox: the mode, what waits, what was
// sent, and the owner's controls.
export function ScholarInboxSync({
  initialOverview,
}: {
  initialOverview: Overview;
}) {
  const [overview, setOverview] = useState(initialOverview);
  const [activity, setActivity] = useState<Activity>({ status: "idle" });
  // Read once: the list says how things stood when the page was opened or
  // last changed.
  const [shownAt, setShownAt] = useState(() => new Date());
  const isWorking = activity.status === "working";
  const { counts } = overview;
  const summary = [
    counts.synced > 0 ? `${counts.synced} sent` : null,
    counts.waiting > 0 ? `${counts.waiting} waiting` : null,
    counts.logged > 0 ? `${counts.logged} recorded by the dry run` : null,
    counts.off > 0 ? `${counts.off} not sent while sync was off` : null,
    counts.not_found > 0 ? `${counts.not_found} not found` : null,
    counts.failed > 0 ? `${counts.failed} failed` : null,
  ].filter(Boolean);

  async function run(request: SyncAction, doneMessage: (queued: number) => string) {
    setActivity({ status: "working" });

    try {
      const response = await fetch("/api/scholar-inbox/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      });
      const result = (await response.json()) as Partial<Overview> & {
        queued?: number;
        error?: string;
        details?: string;
      };

      if (!response.ok || !result.counts || !result.mode) {
        setActivity({
          status: "error",
          message: [result.error ?? "That did not work.", result.details]
            .filter(Boolean)
            .join(" "),
        });
        return;
      }

      setOverview(result as Overview);
      setShownAt(new Date());
      setActivity({ status: "done", message: doneMessage(result.queued ?? 0) });
    } catch {
      setActivity({
        status: "error",
        message: "That did not work. Check your connection.",
      });
    }
  }

  return (
    <section className="mt-12 border-t border-[var(--desk-border)] pt-8">
      <h2 className="font-serif text-2xl font-semibold text-[var(--desk-ink)]">
        Scholar Inbox
      </h2>
      {overview.runsHere ? (
        <>
          <p className="mt-3 text-base leading-7 text-[var(--desk-muted)]">
            {MODE_TEXT[overview.mode]}
          </p>
          <p className="mt-2 text-sm leading-6 text-[var(--desk-muted)]">
            The mode is the variable <code>SCHOLAR_INBOX_SYNC</code> in Vercel
            (<code>off</code>, <code>dry_run</code> or <code>on</code>).{" "}
            {overview.loginKeySet
              ? "A login key is set."
              : "No login key is set yet: add SCHOLAR_INBOX_SHA_KEY for Production, with a link from a digest email as its value."}{" "}
            Papers you skipped together with &quot;Skip all&quot; are never
            sent.
          </p>
        </>
      ) : (
        <p className="mt-3 text-base leading-7 text-[var(--desk-muted)]">
          Ratings are sent by the live site only. This copy of the app (a
          preview, or one on your own machine) notes your verdicts and leaves
          the sending to it. Below is the queue as the live site sees it.
        </p>
      )}

      {overview.pausedAt ? (
        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
          <p className="text-base leading-7">
            Sending is paused. {overview.pauseReason ?? ""} Your verdicts are
            kept and go out once you resume.
          </p>
          <button
            type="button"
            disabled={isWorking}
            onClick={() =>
              void run({ action: "resume" }, () => "Sending resumed.")
            }
            className={`${QUIET_BUTTON_CLASSES} mt-3`}
          >
            Resume sending
          </button>
        </div>
      ) : null}

      {summary.length > 0 ? (
        <p className="mt-4 text-base leading-7 text-[var(--desk-ink)]">
          {summary.join(" · ")}
        </p>
      ) : null}

      {overview.runsHere && overview.mode === "on" && overview.unsent > 0 ? (
        <div className="mt-4">
          <button
            type="button"
            disabled={isWorking}
            onClick={() =>
              void run(
                { action: "send_unsent" },
                (queued) =>
                  `${plural(queued, "verdict is", "verdicts are")} on the way to Scholar Inbox.`,
              )
            }
            className={`${BUTTON_CLASSES} bg-[var(--desk-accent)] text-white hover:brightness-110`}
          >
            Send {plural(overview.unsent, "verdict", "verdicts")} Scholar Inbox
            does not have
          </button>
          <p className="mt-2 text-sm leading-6 text-[var(--desk-muted)]">
            These are verdicts from before the sync, or ones that came due
            during a dry run or while sync was off. They are never sent on
            their own.
          </p>
        </div>
      ) : null}

      {/* A dry run has nothing to add for a verdict it has recorded already. */}
      {overview.runsHere && overview.mode === "dry_run" && overview.older > 0 ? (
        <div className="mt-4">
          <button
            type="button"
            disabled={isWorking}
            onClick={() =>
              void run(
                { action: "send_unsent" },
                () => "Recorded what would be sent. Nothing was sent.",
              )
            }
            className={`${BUTTON_CLASSES} bg-[var(--desk-accent)] text-white hover:brightness-110`}
          >
            Run {plural(overview.older, "earlier verdict", "earlier verdicts")}{" "}
            through the dry run
          </button>
          <p className="mt-2 text-sm leading-6 text-[var(--desk-muted)]">
            These are verdicts from before the sync. The dry run records what
            it would send for them and sends nothing.
          </p>
        </div>
      ) : null}

      {activity.status === "done" ? (
        <p className="mt-3 text-sm text-[var(--desk-muted)]" role="status">
          {activity.message}
        </p>
      ) : null}
      {activity.status === "error" ? (
        <p className="mt-3 text-sm text-red-700 dark:text-red-300" role="alert">
          {activity.message}
        </p>
      ) : null}

      {overview.recent.length > 0 ? (
        <ul className="mt-6 divide-y divide-[var(--desk-border)] border-y border-[var(--desk-border)]">
          {overview.recent.map((entry) => {
            const described = describePaperSync(entry, shownAt);
            const canRetry =
              entry.status === "not_found" || entry.status === "failed";

            return (
              <li
                key={entry.paper_id}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[var(--desk-ink)]">
                    {entry.title ?? `arXiv ${entry.arxiv_id}`}
                  </p>
                  <p className="text-sm leading-6 text-[var(--desk-muted)]">
                    {entry.tossed ? "Tossed. " : ""}
                    {described
                      ? `${described.label}. ${described.detail}`
                      : `Asked for ${describeRating(entry.wanted_rating)}.`}
                  </p>
                </div>
                {canRetry ? (
                  <button
                    type="button"
                    disabled={isWorking}
                    onClick={() =>
                      void run(
                        { action: "retry", paperId: entry.paper_id },
                        () => "The paper is tried again.",
                      )
                    }
                    className={QUIET_BUTTON_CLASSES}
                  >
                    Try again
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
