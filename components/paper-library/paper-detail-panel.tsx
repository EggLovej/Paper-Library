"use client";

import { useMemo, useState } from "react";

import { analysisReplaces, listAnalysisViews } from "@/lib/analysis/views";

import {
  COMPLEXITY_OPTIONS,
  formatDate,
  formatLabel,
  formatModelName,
  getComplexityValue,
  getDetailRetryLabel,
  getPaperTitle,
  getRatingClasses,
  isActivePaper,
} from "./paper-ui";
import { PaperBrief, PaperCloserLook } from "./paper-brief";
import { RatingPicker } from "./rating-picker";
import { ScholarInboxChip } from "./scholar-inbox-chip";
import { StatusPill } from "./status-pill";
import type {
  AnalysisModelOption,
  ComplexityMode,
  Paper,
  SavedProjectIdea,
} from "./types";

type DossierTab =
  | "brief"
  | "closer"
  | "digest"
  | "contributions"
  | "prior"
  | "ideas"
  | "abstract"
  | "details";

type PaperDetailPanelProps = {
  isAdmin: boolean;
  paper: Paper;
  isBusy: boolean;
  onClose: () => void;
  onRatingChange: (rating: string) => void;
  onDelete: () => void;
  onRetry: () => void;
  // Has the given model analyse the paper again; without one, the default.
  onAnalyze: (model?: string) => void;
  // The models the owner can choose from. Empty for visitors.
  analysisModels: AnalysisModelOption[];
  onSaveProjectIdea: (ideaText: string) => void;
  onPrevious: () => void;
  onNext: () => void;
  savedProjectIdeas: SavedProjectIdea[];
  busyProjectIdeaTexts: Set<string>;
  hasPrevious: boolean;
  hasNext: boolean;
  titleByArxivId: Map<string, string>;
  // Technical or plain English. Kept by the library, so it stays the same
  // from one paper to the next.
  complexityMode: ComplexityMode;
  onComplexityModeChange: (mode: ComplexityMode) => void;
};

// A brief shows what to know first and, on a second tab, the evidence behind
// it. The summaries from before briefs existed have four tabs.
const BRIEF_TABS: Array<{ value: DossierTab; label: string }> = [
  { value: "brief", label: "Brief" },
  { value: "closer", label: "Closer look" },
  { value: "abstract", label: "Abstract" },
  { value: "details", label: "Details" },
];

const SUMMARY_TABS: Array<{ value: DossierTab; label: string }> = [
  { value: "digest", label: "Digest" },
  { value: "contributions", label: "Contributions" },
  { value: "prior", label: "Prior Work" },
  { value: "ideas", label: "Ideas" },
  { value: "abstract", label: "Abstract" },
  { value: "details", label: "Details" },
];

export function PaperDetailPanel({
  isAdmin,
  paper,
  isBusy,
  onClose,
  onRatingChange,
  onDelete,
  onRetry,
  onAnalyze,
  analysisModels,
  onSaveProjectIdea,
  onPrevious,
  onNext,
  savedProjectIdeas,
  busyProjectIdeaTexts,
  hasPrevious,
  hasNext,
  titleByArxivId,
  complexityMode,
  onComplexityModeChange,
}: PaperDetailPanelProps) {
  const title = getPaperTitle(paper);
  const source =
    paper.source === "scholar_inbox" ? "Scholar Inbox" : "Manual entry";
  // What there is to read: one brief per model that analysed the paper and,
  // for older papers, the earlier summary.
  const views = useMemo(() => listAnalysisViews(paper), [paper]);
  const [selectedViewKey, setSelectedViewKey] = useState<string | null>(null);
  // An analysis that was just asked for is selected before it exists, so it
  // is shown as soon as it arrives. Until then the first one is.
  const activeView =
    views.find((view) => view.key === selectedViewKey) ?? views[0] ?? null;
  const tabs = activeView?.kind === "summary" ? SUMMARY_TABS : BRIEF_TABS;
  const [selectedTab, setActiveTab] = useState<DossierTab>(tabs[0].value);
  // Switching between a brief and the earlier summary changes the tabs.
  const activeTab = tabs.some((tab) => tab.value === selectedTab)
    ? selectedTab
    : tabs[0].value;
  const isBeingRead = isActivePaper(paper);
  const canAnalyze =
    isAdmin &&
    (paper.processing_status === "completed" ||
      paper.processing_status === "failed" ||
      paper.processing_status === "refused");
  const usableModels = analysisModels.filter((model) => model.available);
  const [chosenModelId, setChosenModelId] = useState<string | null>(null);
  const analysisModelId =
    chosenModelId ??
    (usableModels.find((model) => model.isDefault) ?? usableModels[0])?.id ??
    null;
  const analysisModel =
    analysisModels.find((model) => model.id === analysisModelId) ?? null;
  // A failed attempt at another analysis leaves what was there in place.
  const failedAnalysisNote =
    isAdmin && paper.processing_status === "completed" && paper.processing_error
      ? paper.processing_error
      : null;
  // A brief comes in two versions, the earlier summaries in three.
  const lensOptions =
    activeView?.kind === "summary"
      ? COMPLEXITY_OPTIONS
      : COMPLEXITY_OPTIONS.filter((option) => option.value !== "caveman");
  const activeLens = lensOptions.some(
    (option) => option.value === complexityMode,
  )
    ? complexityMode
    : "easy";
  const savedProjectIdeaTexts = useMemo(
    () => new Set(savedProjectIdeas.map((project) => project.idea_text)),
    [savedProjectIdeas],
  );

  const tabContent = useMemo(() => {
    return {
      digest: getComplexityValue({
        normal: paper.summary_overview,
        easy: paper.summary_overview_easy,
        caveman: paper.summary_overview_caveman,
        mode: activeLens,
      }),
      contributions: getComplexityValue({
        normal: paper.summary_contributions,
        easy: paper.summary_contributions_easy,
        caveman: paper.summary_contributions_caveman,
        mode: activeLens,
      }),
      prior: getComplexityValue({
        normal: paper.summary_prior_work_delta,
        easy: paper.summary_prior_work_delta_easy,
        caveman: paper.summary_prior_work_delta_caveman,
        mode: activeLens,
      }),
    };
  }, [activeLens, paper]);

  return (
    <div
      className="fixed inset-0 z-40 bg-zinc-950/30 p-4 backdrop-blur-sm dark:bg-black/70"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="mx-auto flex h-full max-w-7xl flex-col overflow-hidden rounded-xl border border-[var(--desk-border)] bg-[var(--desk-surface)] shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="shrink-0 border-b border-[var(--desk-border)] bg-[var(--desk-surface)]/95 px-5 py-4 backdrop-blur">
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start">
            <div className="min-w-0">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <StatusPill status={paper.processing_status} />
                {isAdmin ? (
                  <span
                    className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${getRatingClasses(
                      paper.rating,
                    )}`}
                  >
                    {formatLabel(paper.rating)}
                  </span>
                ) : null}
                {isAdmin && paper.scholar_inbox ? (
                  <ScholarInboxChip info={paper.scholar_inbox} />
                ) : null}
                <span className="rounded-full bg-[var(--desk-surface-2)] px-2.5 py-1 text-xs font-medium text-[var(--desk-muted)] ring-1 ring-inset ring-[var(--desk-border)]">
                  {paper.arxiv_id}
                </span>
                {views.length === 1 ? (
                  <span className="rounded-full bg-[var(--desk-surface-2)] px-2.5 py-1 text-xs font-medium text-[var(--desk-muted)] ring-1 ring-inset ring-[var(--desk-border)]">
                    {views[0].label}
                  </span>
                ) : null}
                {isBeingRead && paper.latest_job?.kind === "analyze" ? (
                  <span className="rounded-full bg-[var(--desk-surface-2)] px-2.5 py-1 text-xs font-medium text-[var(--desk-muted)] ring-1 ring-inset ring-[var(--desk-border)]">
                    {paper.latest_job.model
                      ? `${formatModelName(paper.latest_job.model)} is analyzing`
                      : "Being analyzed again"}
                  </span>
                ) : null}
              </div>
              <h2 className="line-clamp-2 font-serif text-2xl font-semibold leading-8 text-[var(--desk-ink)] lg:text-3xl">
                {title}
              </h2>
              <p className="mt-1 line-clamp-1 text-sm text-[var(--desk-muted)]">
                {paper.authors?.length
                  ? paper.authors.join(", ")
                  : "Authors pending"}
              </p>
            </div>

            {/* On a medium-wide screen the actions take two rows, so the
                title keeps its room. */}
            <div className="flex flex-wrap items-center gap-2 lg:max-w-lg lg:justify-end xl:max-w-none">
              {isAdmin ? (
                <RatingPicker
                  value={paper.rating}
                  disabled={isBusy}
                  label={`Verdict for ${title}`}
                  onChange={onRatingChange}
                />
              ) : null}
              <a
                href={paper.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-10 items-center rounded-md bg-[var(--desk-accent)] px-4 text-sm font-medium text-white transition hover:brightness-110"
              >
                Open PDF
              </a>
              {isAdmin && paper.processing_status === "failed" ? (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onRetry}
                  className="min-h-10 rounded-md border border-amber-200 bg-amber-50 px-4 text-sm font-medium text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200 dark:hover:bg-amber-900"
                >
                  Try again
                </button>
              ) : null}
              {canAnalyze ? (
                <div className="flex items-stretch">
                  {analysisModels.length > 0 ? (
                    <select
                      value={analysisModelId ?? ""}
                      disabled={isBusy || usableModels.length === 0}
                      aria-label="Model for the new analysis"
                      onChange={(event) => setChosenModelId(event.target.value)}
                      className="min-h-10 rounded-l-md border border-r-0 border-[var(--desk-border)] bg-[var(--desk-surface)] px-3 pr-8 text-sm font-medium text-[var(--desk-ink)] outline-none transition focus:border-teal-600 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {analysisModels.map((model) => (
                        <option
                          key={model.id}
                          value={model.id}
                          disabled={!model.available}
                        >
                          {model.label}
                          {model.available
                            ? analysisReplaces(paper, model.id)
                              ? " (replace)"
                              : " (add)"
                            : " (no API key)"}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  <button
                    type="button"
                    disabled={
                      isBusy ||
                      (analysisModels.length > 0 && usableModels.length === 0)
                    }
                    title={
                      analysisModel
                        ? analysisReplaces(paper, analysisModel.id)
                          ? `Replaces what ${analysisModel.label} wrote about this paper.`
                          : `Adds an analysis by ${analysisModel.label} and keeps the others.`
                        : undefined
                    }
                    onClick={() => {
                      setSelectedViewKey(analysisModelId);
                      onAnalyze(analysisModelId ?? undefined);
                    }}
                    className={`min-h-10 border border-[var(--desk-border)] bg-[var(--desk-surface-2)] px-4 text-sm font-medium text-[var(--desk-accent)] transition hover:bg-[var(--desk-surface)] disabled:cursor-not-allowed disabled:opacity-50 ${
                      analysisModels.length > 0 ? "rounded-r-md" : "rounded-md"
                    }`}
                  >
                    Analyze again
                  </button>
                </div>
              ) : null}
              {isAdmin ? (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onDelete}
                  className="min-h-10 rounded-md border border-red-200 bg-transparent px-4 text-sm font-medium text-[var(--desk-danger)] transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-red-900 dark:hover:bg-red-950"
                >
                  Toss
                </button>
              ) : null}
              <button
                type="button"
                onClick={onClose}
                className="min-h-10 rounded-md border border-[var(--desk-border)] bg-[var(--desk-surface)] px-4 text-sm font-medium text-[var(--desk-ink)] transition hover:bg-[var(--desk-surface-2)]"
              >
                Close
              </button>
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            <nav
              aria-label="Dossier sections"
              className="flex gap-2 overflow-x-auto pb-1"
            >
              {tabs.map((tab) => (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => setActiveTab(tab.value)}
                  className={`min-h-10 shrink-0 rounded-md border px-3 text-sm font-medium transition ${
                    activeTab === tab.value
                      ? "border-[var(--desk-accent)] bg-[var(--desk-surface-2)] text-[var(--desk-accent)]"
                      : "border-[var(--desk-border)] bg-[var(--desk-surface)] text-[var(--desk-ink)] hover:bg-[var(--desk-surface-2)]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </nav>

            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              {views.length > 1 ? (
                <div
                  role="group"
                  aria-label="Analysis by"
                  className="flex flex-col gap-2 sm:flex-row sm:items-center"
                >
                  <span className="text-xs font-semibold uppercase tracking-wide text-[var(--desk-muted)]">
                    Analysis by
                  </span>
                  <div className="inline-flex w-fit flex-wrap rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface-2)] p-1">
                    {views.map((view) => (
                      <button
                        key={view.key}
                        type="button"
                        aria-pressed={activeView?.key === view.key}
                        title={
                          view.kind === "summary"
                            ? `Written by ${formatModelName(view.model)} before briefs existed.`
                            : undefined
                        }
                        onClick={() => setSelectedViewKey(view.key)}
                        className={`min-h-8 rounded-md px-3 text-sm font-medium transition ${
                          activeView?.key === view.key
                            ? "bg-[var(--desk-surface)] text-[var(--desk-ink)] shadow-sm"
                            : "text-[var(--desk-muted)] hover:bg-[var(--desk-surface)]/70"
                        }`}
                      >
                        {view.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {activeView &&
              (activeView.kind === "summary" || activeTab === "brief") ? (
                <div
                  role="group"
                  aria-label="Explanation lens"
                  className="flex flex-col gap-2 sm:flex-row sm:items-center"
                >
                  <span className="text-xs font-semibold uppercase tracking-wide text-[var(--desk-muted)]">
                    Explanation lens
                  </span>
                  <div className="inline-flex w-fit rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface-2)] p-1">
                    {lensOptions.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={activeLens === option.value}
                        onClick={() => onComplexityModeChange(option.value)}
                        className={`min-h-8 rounded-md px-3 text-sm font-medium transition ${
                          activeLens === option.value
                            ? "bg-[var(--desk-surface)] text-[var(--desk-ink)] shadow-sm"
                            : "text-[var(--desk-muted)] hover:bg-[var(--desk-surface)]/70"
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </header>

        <div
          // A new tab starts at its top, not where the last one was left.
          key={activeTab}
          className="min-h-0 flex-1 overflow-y-auto px-5 py-6"
        >
          <div className="mx-auto max-w-4xl">
            {failedAnalysisNote ? (
              <p
                role="status"
                className="mb-5 rounded-lg border border-red-200 bg-red-50 p-4 text-sm leading-6 text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
              >
                <span className="font-semibold">
                  {paper.latest_job?.model
                    ? `The analysis by ${formatModelName(paper.latest_job.model)} failed. `
                    : "The last analysis failed. "}
                </span>
                {failedAnalysisNote} What was here before is unchanged.
              </p>
            ) : null}
            {activeTab === "brief" ? (
              activeView?.kind === "brief" ? (
                <PaperBrief
                  // The owner's verdict is about the paper, so it stays in
                  // place whichever model's brief is shown.
                  brief={activeView.brief}
                  relevance={isAdmin ? paper.relevance : null}
                  titleByArxivId={titleByArxivId}
                  plain={activeLens !== "normal"}
                  isAdmin={isAdmin}
                  savedProjectIdeaTexts={savedProjectIdeaTexts}
                  busyProjectIdeaTexts={busyProjectIdeaTexts}
                  onSaveProjectIdea={onSaveProjectIdea}
                />
              ) : (
                <ReadingSection
                  title="Brief"
                  value={
                    paper.processing_status === "failed" ||
                    paper.processing_status === "refused"
                      ? (paper.processing_error ??
                        "This paper could not be read.")
                      : null
                  }
                />
              )
            ) : null}
            {activeTab === "closer" && activeView?.kind === "brief" ? (
              <PaperCloserLook brief={activeView.brief} />
            ) : null}
            {activeTab === "digest" ? (
              <ReadingSection title="Digest" value={tabContent.digest} />
            ) : null}
            {activeTab === "contributions" ? (
              <ReadingSection
                title="Contributions"
                value={tabContent.contributions}
              />
            ) : null}
            {activeTab === "prior" ? (
              <ReadingSection title="Prior Work" value={tabContent.prior} />
            ) : null}
            {activeTab === "ideas" ? (
              <ProjectIdeas
                isAdmin={isAdmin}
                values={paper.summary_project_ideas}
                savedProjectIdeas={savedProjectIdeas}
                busyProjectIdeaTexts={busyProjectIdeaTexts}
                onSaveProjectIdea={onSaveProjectIdea}
              />
            ) : null}
            {activeTab === "abstract" ? (
              <ReadingSection title="Abstract" value={paper.abstract} />
            ) : null}
            {activeTab === "details" ? (
              <DossierDetails
                isAdmin={isAdmin}
                paper={paper}
                source={source}
                analyzedBy={views.map((view) => view.label)}
              />
            ) : null}
          </div>
        </div>

        <footer className="shrink-0 border-t border-[var(--desk-border)] bg-[var(--desk-surface)]/95 px-5 py-3 backdrop-blur">
          <div className="mx-auto flex max-w-4xl items-center justify-between gap-3">
            <button
              type="button"
              disabled={!hasPrevious}
              onClick={onPrevious}
              className="min-h-10 rounded-md border border-[var(--desk-border)] bg-[var(--desk-surface)] px-4 text-sm font-medium text-[var(--desk-ink)] transition hover:bg-[var(--desk-surface-2)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              Previous
            </button>
            <p className="hidden text-sm text-[var(--desk-muted)] sm:block">
              Move through the current paper stack
            </p>
            <button
              type="button"
              disabled={!hasNext}
              onClick={onNext}
              className="min-h-10 rounded-md border border-[var(--desk-border)] bg-[var(--desk-surface)] px-4 text-sm font-medium text-[var(--desk-ink)] transition hover:bg-[var(--desk-surface-2)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}

function ReadingSection({
  title,
  value,
}: {
  title: string;
  value?: string | null;
}) {
  return (
    <article className="rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface)] p-6">
      <h3 className="font-serif text-3xl font-semibold text-[var(--desk-ink)]">
        {title}
      </h3>
      <p className="mt-5 whitespace-pre-wrap text-base leading-8 text-[var(--desk-ink)]">
        {value || "Pending"}
      </p>
    </article>
  );
}

function ProjectIdeas({
  isAdmin,
  values,
  savedProjectIdeas,
  busyProjectIdeaTexts,
  onSaveProjectIdea,
}: {
  isAdmin: boolean;
  values?: string[] | null;
  savedProjectIdeas: SavedProjectIdea[];
  busyProjectIdeaTexts: Set<string>;
  onSaveProjectIdea: (ideaText: string) => void;
}) {
  const savedIdeaTexts = new Set(
    savedProjectIdeas.map((project) => project.idea_text),
  );

  return (
    <section>
      <h3 className="font-serif text-3xl font-semibold text-[var(--desk-ink)]">
        Ideas
      </h3>
      {values?.length ? (
        <ol className="mt-5 grid gap-4">
          {values.map((value, index) => (
            <li
              key={value}
              className="grid gap-4 rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface)] p-5 text-base leading-8 text-[var(--desk-ink)] sm:grid-cols-[2.5rem_1fr_auto]"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--desk-surface-2)] text-sm font-semibold text-[var(--desk-accent)] ring-1 ring-inset ring-[var(--desk-border)]">
                {index + 1}
              </span>
              <span>{value}</span>
              {isAdmin ? (
                <button
                  type="button"
                  disabled={
                    savedIdeaTexts.has(value) || busyProjectIdeaTexts.has(value)
                  }
                  onClick={() => onSaveProjectIdea(value)}
                  className="min-h-10 self-start rounded-md border border-[var(--desk-border)] bg-[var(--desk-surface-2)] px-3 text-sm font-medium text-[var(--desk-accent)] transition hover:bg-[var(--desk-surface)] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {savedIdeaTexts.has(value)
                    ? "Saved"
                    : busyProjectIdeaTexts.has(value)
                      ? "Saving"
                      : "Save project"}
                </button>
              ) : null}
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-5 rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface)] p-6 text-base leading-8 text-[var(--desk-ink)]">
          Pending
        </p>
      )}
    </section>
  );
}

function DossierDetails({
  isAdmin,
  paper,
  source,
  analyzedBy,
}: {
  isAdmin: boolean;
  paper: Paper;
  source: string;
  analyzedBy: string[];
}) {
  const details = [
    { label: "Added", value: formatDate(paper.created_at) },
    { label: "Source", value: source },
    { label: "Source ID", value: paper.source_paper_id ?? paper.arxiv_id },
    // How the processing went is shown to the owner only.
    ...(isAdmin
      ? [
          { label: "Job Status", value: formatLabel(paper.latest_job?.status) },
          { label: "Tries", value: getDetailRetryLabel(paper) },
        ]
      : []),
    {
      label: "Analyzed by",
      value:
        analyzedBy.length > 0 ? analyzedBy.join(", ") : "Pending completion",
    },
  ];

  return (
    <section>
      <h3 className="font-serif text-3xl font-semibold text-[var(--desk-ink)]">
        Details
      </h3>
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {details.map((detail) => (
          <InfoTile
            key={detail.label}
            label={detail.label}
            value={detail.value}
          />
        ))}
      </div>
      {paper.processing_error || paper.latest_job?.last_error ? (
        <div className="mt-5 rounded-lg border border-red-200 bg-red-50 p-5 text-sm leading-7 text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
          <h4 className="text-xs font-semibold uppercase tracking-wide">
            Processing Error
          </h4>
          <p className="mt-2">
            {paper.processing_error ?? paper.latest_job?.last_error}
          </p>
        </div>
      ) : null}
    </section>
  );
}

function InfoTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-[var(--desk-border)] bg-[var(--desk-surface-2)] px-3 py-2">
      <div className="text-xs font-medium uppercase tracking-wide text-[var(--desk-muted)]">
        {label}
      </div>
      <div className="mt-1 truncate text-sm font-medium text-[var(--desk-ink)]">
        {value}
      </div>
    </div>
  );
}
