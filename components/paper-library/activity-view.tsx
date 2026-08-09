"use client";

import { useMemo, useState } from "react";

import { buildActivityEvents, filterActivityEvents } from "./activity-events";
import { buildActivityInsight } from "./activity-insights";
import {
  ActivityEventCard,
  ActivityInsightPanel,
  ActivitySummaryGrid,
} from "./activity-panels";
import {
  CATEGORY_OPTIONS,
  STATUS_OPTIONS,
  type ActivityCategory,
  type ActivityInsightId,
  type ActivityStatus,
} from "./activity-types";
import type { ActivityState, Paper } from "./types";

export function ActivityView({
  isAdmin,
  activityState,
  papers,
  searchQuery,
  onRefresh,
  onOpenPaper,
  onResendReportEmail,
  busyPaperIds,
}: {
  isAdmin: boolean;
  activityState: ActivityState;
  papers: Paper[];
  searchQuery: string;
  onRefresh: () => void;
  onOpenPaper: (paperId: string) => void;
  onResendReportEmail: (paperId: string) => void;
  busyPaperIds: Set<string>;
}) {
  const [categoryFilter, setCategoryFilter] =
    useState<ActivityCategory>("all");
  const [statusFilter, setStatusFilter] = useState<ActivityStatus>("all");
  const [selectedInsight, setSelectedInsight] =
    useState<ActivityInsightId | null>(null);
  const activity = activityState.activity;
  const events = useMemo(
    () => (activity ? buildActivityEvents(activity, papers) : []),
    [activity, papers],
  );
  const visibleEvents = useMemo(
    () =>
      filterActivityEvents(events, {
        category: categoryFilter,
        searchQuery,
        status: statusFilter,
      }),
    [categoryFilter, events, searchQuery, statusFilter],
  );
  const focusedInsight =
    selectedInsight && activity
      ? buildActivityInsight(selectedInsight, activity)
      : null;

  if (!isAdmin) {
    return (
      <div className="rounded-lg border border-dashed border-[var(--desk-border)] bg-[var(--desk-surface)] px-4 py-10 text-center">
        <p className="font-serif text-2xl font-semibold text-[var(--desk-ink)]">
          Curator mode required
        </p>
        <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-[var(--desk-muted)]">
          Activity contains webhook diagnostics, job errors, and email delivery
          state. Enter curator mode to inspect it.
        </p>
      </div>
    );
  }

  if (activityState.status === "error") {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-6 text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
        {activityState.message}
      </div>
    );
  }

  if (!activity) {
    return (
      <div className="rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface)] px-4 py-10 text-center text-sm text-[var(--desk-muted)]">
        Loading activity
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <ActivitySummaryGrid
        activity={activity}
        selectedInsight={selectedInsight}
        onSelectInsight={(insight) =>
          setSelectedInsight((current) => (current === insight ? null : insight))
        }
      />

      {focusedInsight ? (
        <ActivityInsightPanel
          insight={focusedInsight}
          onClose={() => setSelectedInsight(null)}
          onOpenPaper={onOpenPaper}
          onResendReportEmail={onResendReportEmail}
          busyPaperIds={busyPaperIds}
        />
      ) : null}

      <div className="rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface)] p-4 shadow-sm">
        <div className="mb-4 flex flex-col gap-1">
          <p className="font-serif text-xl font-semibold text-[var(--desk-ink)]">
            Event history
          </p>
          <p className="text-sm leading-6 text-[var(--desk-muted)]">
            Append-only audit events plus recent queue, ingest, and report
            snapshots. The issue tiles above show current state.
          </p>
        </div>

        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-2">
            {CATEGORY_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setCategoryFilter(option.value)}
                className={`min-h-9 rounded-md border px-3 text-sm font-medium transition ${
                  categoryFilter === option.value
                    ? "border-[var(--desk-accent)] bg-[var(--desk-surface-2)] text-[var(--desk-accent)]"
                    : "border-[var(--desk-border)] bg-[var(--desk-surface)] text-[var(--desk-ink)] hover:bg-[var(--desk-surface-2)]"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-sm font-medium text-[var(--desk-muted)]">
              Status
              <select
                value={statusFilter}
                onChange={(event) =>
                  setStatusFilter(event.target.value as ActivityStatus)
                }
                className="min-h-10 rounded-md border border-[var(--desk-border)] bg-[var(--desk-surface)] px-3 text-sm text-[var(--desk-ink)] outline-none transition focus:border-[var(--desk-accent)] focus:ring-2 focus:ring-teal-100 dark:focus:ring-teal-950"
              >
                {STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={onRefresh}
              disabled={activityState.status === "loading"}
              className="min-h-10 rounded-md border border-[var(--desk-border)] bg-[var(--desk-surface)] px-4 text-sm font-medium text-[var(--desk-ink)] transition hover:bg-[var(--desk-surface-2)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {activityState.status === "loading" ? "Refreshing" : "Refresh"}
            </button>
          </div>
        </div>
      </div>

      <div className="grid gap-3">
        {visibleEvents.map((event) => (
          <ActivityEventCard
            key={event.id}
            event={event}
            onOpenPaper={onOpenPaper}
          />
        ))}
      </div>

      {visibleEvents.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--desk-border)] bg-[var(--desk-surface)] px-4 py-10 text-center text-sm text-[var(--desk-muted)]">
          No activity matches these filters.
        </div>
      ) : null}
    </div>
  );
}
