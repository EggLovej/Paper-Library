import {
  detailClasses,
  formatRelativeAge,
  neutralChipClasses,
  statusClasses,
  toneText,
} from "./activity-format";
import type {
  ActivityEvent,
  ActivityInsight,
  ActivityInsightId,
} from "./activity-types";
import { formatDateTime } from "./paper-ui";
import type { ActivityData } from "./types";

export function ActivitySummaryGrid({
  activity,
  selectedInsight,
  onSelectInsight,
}: {
  activity: ActivityData;
  selectedInsight: ActivityInsightId | null;
  onSelectInsight: (insight: ActivityInsightId) => void;
}) {
  const summary = activity.summary;
  const tiles = [
    {
      id: "open_issues",
      label: "Open issues",
      value: summary.openIssueCount,
      detail: "Failures, email gaps, waiting reports",
      tone: summary.openIssueCount > 0 ? "bad" : "good",
    },
    {
      id: "queue",
      label: "Queue",
      value: summary.pendingJobs + summary.processingJobs,
      detail: `${summary.pendingJobs} pending · ${summary.processingJobs} processing`,
      tone: summary.pendingJobs + summary.processingJobs > 0 ? "info" : "neutral",
    },
    {
      id: "failed_jobs",
      label: "Failed jobs",
      value: summary.failedJobs,
      detail: "Recent job failures",
      tone: summary.failedJobs > 0 ? "bad" : "neutral",
    },
    {
      id: null,
      label: "Last queue run",
      value: summary.lastQueueRunAt
        ? formatRelativeAge(summary.lastQueueRunAt)
        : "Never",
      detail: formatDateTime(summary.lastQueueRunAt),
      tone: summary.lastQueueRunAt ? "good" : "warn",
    },
  ] as const;

  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
      {tiles.map((tile) => {
        const content = (
          <>
            <p className="text-xs font-semibold uppercase tracking-wide text-[var(--desk-muted)]">
              {tile.label}
            </p>
            <p
              className={`mt-2 font-serif text-3xl font-semibold ${toneText(tile.tone)}`}
            >
              {tile.value}
            </p>
            <p className="mt-1 text-sm text-[var(--desk-muted)]">
              {tile.detail}
            </p>
          </>
        );

        if (!tile.id) {
          return (
            <div
              key={tile.label}
              className="rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface)] p-4 shadow-sm"
            >
              {content}
            </div>
          );
        }

        return (
          <button
            key={tile.label}
            type="button"
            onClick={() => onSelectInsight(tile.id)}
            className={`cursor-pointer rounded-lg border bg-[var(--desk-surface)] p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:bg-[var(--desk-surface-2)] ${
              tile.id === selectedInsight
                ? "border-[var(--desk-accent)] ring-2 ring-teal-100 dark:ring-teal-950"
                : "border-[var(--desk-border)]"
            }`}
          >
            {content}
          </button>
        );
      })}
    </div>
  );
}

export function ActivityInsightPanel({
  insight,
  onClose,
  onOpenPaper,
  onResendReportEmail,
  busyPaperIds,
}: {
  insight: ActivityInsight;
  onClose: () => void;
  onOpenPaper: (paperId: string) => void;
  onResendReportEmail: (paperId: string) => void;
  busyPaperIds: Set<string>;
}) {
  return (
    <section className="rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface)] p-4 shadow-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--desk-muted)]">
            Current state
          </p>
          <h3 className="mt-1 font-serif text-xl font-semibold text-[var(--desk-ink)]">
            {insight.title}
          </h3>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-[var(--desk-muted)]">
            {insight.description}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="min-h-9 rounded-md border border-[var(--desk-border)] bg-[var(--desk-surface-2)] px-3 text-sm font-medium text-[var(--desk-ink)] transition hover:bg-[var(--desk-surface)]"
        >
          Close
        </button>
      </div>

      {insight.items.length > 0 ? (
        <div className="mt-4 grid gap-2">
          {insight.items.map((item) => (
            <article
              key={item.id}
              className="grid gap-3 rounded-md border border-[var(--desk-border)] bg-[var(--desk-surface-2)] p-3 lg:grid-cols-[minmax(0,1fr)_auto]"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${statusClasses(item.statusTone)}`}
                  >
                    {item.status}
                  </span>
                  {item.chips?.map((chip) => (
                    <span
                      key={chip.label}
                      className={`rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${chip.className ?? neutralChipClasses()}`}
                    >
                      {chip.label}
                    </span>
                  ))}
                </div>
                <h4 className="mt-2 font-serif text-base font-semibold text-[var(--desk-ink)]">
                  {item.paperId ? (
                    <button
                      type="button"
                      onClick={() => onOpenPaper(item.paperId!)}
                      className="cursor-pointer text-left transition hover:text-[var(--desk-accent)]"
                    >
                      {item.title}
                    </button>
                  ) : (
                    item.title
                  )}
                </h4>
                <p className="mt-1 text-sm leading-6 text-[var(--desk-muted)]">
                  {item.subtitle}
                </p>
                {item.detail ? (
                  <p
                    className={`mt-2 line-clamp-2 rounded-md px-3 py-2 text-sm leading-6 ${detailClasses(item.statusTone === "bad" ? "bad" : "neutral")}`}
                  >
                    {item.detail}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2 lg:flex-col lg:items-end lg:self-start">
                {item.action && item.paperId ? (
                  <button
                    type="button"
                    onClick={() => onResendReportEmail(item.paperId!)}
                    disabled={busyPaperIds.has(item.paperId)}
                    className="min-h-9 rounded-md border border-[var(--desk-accent)] bg-[var(--desk-surface)] px-3 text-sm font-medium text-[var(--desk-accent)] transition hover:bg-[var(--desk-surface-2)] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {busyPaperIds.has(item.paperId)
                      ? item.action.busyLabel
                      : item.action.label}
                  </button>
                ) : null}
                {item.paperId ? (
                  <button
                    type="button"
                    onClick={() => onOpenPaper(item.paperId!)}
                    className="min-h-9 rounded-md border border-[var(--desk-border)] bg-[var(--desk-surface)] px-3 text-sm font-medium text-[var(--desk-accent)] transition hover:bg-[var(--desk-surface-2)]"
                  >
                    Open paper
                  </button>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="mt-4 rounded-md border border-dashed border-[var(--desk-border)] bg-[var(--desk-surface-2)] px-4 py-8 text-center text-sm text-[var(--desk-muted)]">
          {insight.emptyMessage}
        </div>
      )}
    </section>
  );
}

export function ActivityEventCard({
  event,
  onOpenPaper,
}: {
  event: ActivityEvent;
  onOpenPaper: (paperId: string) => void;
}) {
  return (
    <article className="grid gap-3 rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface)] p-4 shadow-sm lg:grid-cols-[8rem_minmax(0,1fr)_10rem]">
      <div className="flex flex-wrap items-center gap-2 lg:block">
        <span className="rounded-full bg-[var(--desk-surface-2)] px-2.5 py-1 text-xs font-semibold uppercase tracking-wide text-[var(--desk-muted)] ring-1 ring-inset ring-[var(--desk-border)]">
          {event.category}
        </span>
        <span
          className={`ml-0 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset lg:mt-2 lg:inline-flex ${statusClasses(event.statusTone)}`}
        >
          {event.status}
        </span>
      </div>

      <div className="min-w-0">
        <h3 className="font-serif text-lg font-semibold leading-6 text-[var(--desk-ink)]">
          {event.titleLinksToPaper && event.paperId ? (
            <button
              type="button"
              onClick={() => onOpenPaper(event.paperId!)}
              className="cursor-pointer text-left transition hover:text-[var(--desk-accent)]"
            >
              {event.title}
            </button>
          ) : (
            event.title
          )}
        </h3>
        {event.subtitle ? (
          <p className="mt-1 text-sm leading-6 text-[var(--desk-muted)]">
            {event.subtitleLinksToPaper && event.paperId ? (
              <button
                type="button"
                onClick={() => onOpenPaper(event.paperId!)}
                className="cursor-pointer text-left transition hover:text-[var(--desk-accent)]"
              >
                {event.subtitle}
              </button>
            ) : (
              event.subtitle
            )}
          </p>
        ) : null}
        {event.chips?.length ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {event.chips.map((chip) => (
              <span
                key={chip.label}
                className={`inline-flex min-h-7 items-center rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${chip.className ?? neutralChipClasses()}`}
              >
                {chip.label}
              </span>
            ))}
          </div>
        ) : null}
        {event.detail ? (
          <p
            className={`mt-3 line-clamp-2 rounded-md px-3 py-2 text-sm leading-6 ${detailClasses(event.detailTone)}`}
          >
            {event.detail}
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-end justify-between gap-2 lg:min-h-full lg:flex-col lg:justify-between">
        {event.paperId ? (
          <button
            type="button"
            onClick={() => onOpenPaper(event.paperId!)}
            className="min-h-9 rounded-md border border-[var(--desk-border)] bg-[var(--desk-surface-2)] px-3 text-sm font-medium text-[var(--desk-accent)] transition hover:bg-[var(--desk-surface)] lg:self-end"
          >
            Open paper
          </button>
        ) : null}
        <span className="text-sm text-[var(--desk-muted)] lg:self-end lg:text-right">
          {formatDateTime(event.timestamp)}
        </span>
      </div>
    </article>
  );
}
