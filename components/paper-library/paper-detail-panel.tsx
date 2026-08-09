"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

import {
  COMPLEXITY_OPTIONS,
  formatDate,
  formatLabel,
  formatModelName,
  getComplexityValue,
  getDetailRetryLabel,
  getPaperTitle,
  getRatingClasses,
} from "./paper-ui";
import { RatingPicker } from "./rating-picker";
import { StatusPill } from "./status-pill";
import type { ComplexityMode, Paper, SavedProjectIdea } from "./types";

type DossierTab = "digest" | "contributions" | "prior" | "ideas" | "abstract" | "details";

type PaperDetailPanelProps = {
  isAdmin: boolean;
  paper: Paper;
  isBusy: boolean;
  onClose: () => void;
  onRatingChange: (rating: string) => void;
  onDelete: () => void;
  onRetry: () => void;
  onReprocess: () => void;
  onSaveProjectIdea: (ideaText: string) => void;
  onPrevious: () => void;
  onNext: () => void;
  savedProjectIdeas: SavedProjectIdea[];
  busyProjectIdeaTexts: Set<string>;
  hasPrevious: boolean;
  hasNext: boolean;
};

const DOSSIER_TABS: Array<{ value: DossierTab; label: string }> = [
  { value: "digest", label: "Digest" },
  { value: "contributions", label: "Contributions" },
  { value: "prior", label: "Prior Work" },
  { value: "ideas", label: "Ideas" },
  { value: "abstract", label: "Abstract" },
  { value: "details", label: "Details" },
];

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

export function PaperDetailPanel({
  isAdmin,
  paper,
  isBusy,
  onClose,
  onRatingChange,
  onDelete,
  onRetry,
  onReprocess,
  onSaveProjectIdea,
  onPrevious,
  onNext,
  savedProjectIdeas,
  busyProjectIdeaTexts,
  hasPrevious,
  hasNext,
}: PaperDetailPanelProps) {
  const title = getPaperTitle(paper);
  const source =
    paper.source === "scholar_inbox" ? "Scholar Inbox" : "Manual entry";
  const [activeTab, setActiveTab] = useState<DossierTab>("digest");
  const [complexityMode, setComplexityMode] =
    useState<ComplexityMode>("normal");
  const dialogRef = useRef<HTMLElement>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const background = document.getElementById("paper-library-content");
    const hadBackgroundInert = background?.hasAttribute("inert") ?? false;
    const previousAriaHidden = background?.getAttribute("aria-hidden") ?? null;
    const previousBodyOverflow = document.body.style.overflow;

    if (background) {
      background.setAttribute("inert", "");
      background.setAttribute("aria-hidden", "true");
    }

    document.body.style.overflow = "hidden";

    dialogRef.current?.focus();

    return () => {
      if (background) {
        if (!hadBackgroundInert) {
          background.removeAttribute("inert");
        }
        if (previousAriaHidden === null) {
          background.removeAttribute("aria-hidden");
        } else {
          background.setAttribute("aria-hidden", previousAriaHidden);
        }
      }

      document.body.style.overflow = previousBodyOverflow;
      previouslyFocused?.focus();
    };
  }, []);

  useEffect(() => {
    function handleDialogKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key !== "Tab" || !dialogRef.current) {
        return;
      }

      const focusableElements = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter((element) => element.getClientRects().length > 0);

      if (!focusableElements.length) {
        event.preventDefault();
        dialogRef.current.focus();
        return;
      }

      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];
      const activeElement = document.activeElement;

      if (
        event.shiftKey &&
        (activeElement === firstElement || activeElement === dialogRef.current)
      ) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && activeElement === lastElement) {
        event.preventDefault();
        firstElement.focus();
      }
    }

    document.addEventListener("keydown", handleDialogKeyDown);
    return () => document.removeEventListener("keydown", handleDialogKeyDown);
  }, []);

  function handleTabKeyDown(
    event: ReactKeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    let nextIndex = index;

    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % DOSSIER_TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + DOSSIER_TABS.length) % DOSSIER_TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = DOSSIER_TABS.length - 1;
    } else {
      return;
    }

    event.preventDefault();
    setActiveTab(DOSSIER_TABS[nextIndex].value);
    tabRefs.current[nextIndex]?.focus();
  }

  const tabContent = useMemo(() => {
    return {
      digest: getComplexityValue({
        normal: paper.summary_overview,
        easy: paper.summary_overview_easy,
        caveman: paper.summary_overview_caveman,
        mode: complexityMode,
      }),
      contributions: getComplexityValue({
        normal: paper.summary_contributions,
        easy: paper.summary_contributions_easy,
        caveman: paper.summary_contributions_caveman,
        mode: complexityMode,
      }),
      prior: getComplexityValue({
        normal: paper.summary_prior_work_delta,
        easy: paper.summary_prior_work_delta_easy,
        caveman: paper.summary_prior_work_delta_caveman,
        mode: complexityMode,
      }),
    };
  }, [complexityMode, paper]);

  return (
    <div
      className="fixed inset-0 z-40 bg-zinc-950/30 p-0 backdrop-blur-sm dark:bg-black/70 sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="mx-auto flex h-full max-w-7xl flex-col overflow-hidden border border-[var(--desk-border)] bg-[var(--desk-surface)] shadow-2xl sm:rounded-xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="shrink-0 border-b border-[var(--desk-border)] bg-[var(--desk-surface)]/95 px-4 py-3 backdrop-blur sm:px-5 sm:py-4">
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start lg:gap-4">
            <div className="min-w-0">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <StatusPill status={paper.processing_status} />
                <span
                  className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${getRatingClasses(
                    paper.rating,
                  )}`}
                >
                  {formatLabel(paper.rating)}
                </span>
                <span className="rounded-full bg-[var(--desk-surface-2)] px-2.5 py-1 text-xs font-medium text-[var(--desk-muted)] ring-1 ring-inset ring-[var(--desk-border)]">
                  {paper.arxiv_id}
                </span>
                {paper.processing_status === "completed" ? (
                  <span className="rounded-full bg-[var(--desk-surface-2)] px-2.5 py-1 text-xs font-medium text-[var(--desk-muted)] ring-1 ring-inset ring-[var(--desk-border)]">
                    {formatModelName(paper.processing_model)}
                  </span>
                ) : null}
              </div>
              <h2 className="font-serif text-xl font-semibold leading-7 text-[var(--desk-ink)] sm:line-clamp-2 sm:text-2xl sm:leading-8 lg:text-3xl">
                {title}
              </h2>
              <p className="mt-1 line-clamp-2 text-sm text-[var(--desk-muted)] sm:line-clamp-1">
                {paper.authors?.length
                  ? paper.authors.join(", ")
                  : "Authors pending"}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 lg:justify-end">
              <button
                type="button"
                onClick={onClose}
                className="order-first min-h-10 rounded-md border border-[var(--desk-border)] bg-[var(--desk-surface)] px-4 text-sm font-medium text-[var(--desk-ink)] transition hover:bg-[var(--desk-surface-2)] lg:order-last"
              >
                Close
              </button>
              <a
                href={paper.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-10 items-center rounded-md bg-[var(--desk-accent)] px-4 text-sm font-medium text-white transition hover:brightness-110"
              >
                Open PDF on arXiv
              </a>
              {isAdmin ? (
                <RatingPicker
                  value={paper.rating}
                  disabled={isBusy}
                  label={`Verdict for ${title}`}
                  onChange={onRatingChange}
                />
              ) : null}
              {isAdmin ? (
                <details className="relative order-4 lg:order-none">
                  <summary className="flex min-h-10 list-none items-center rounded-md border border-[var(--desk-border)] bg-[var(--desk-surface-2)] px-4 text-sm font-medium text-[var(--desk-ink)] transition hover:bg-[var(--desk-surface)]">
                    More
                  </summary>
                  <div className="absolute right-0 top-full z-20 mt-2 grid min-w-48 gap-1 rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface)] p-2 shadow-xl">
                    {paper.processing_status === "failed" ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={onRetry}
                        className="min-h-10 rounded-md px-3 text-left text-sm font-medium text-amber-800 transition hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-50 dark:text-amber-200 dark:hover:bg-amber-950"
                      >
                        Try again
                      </button>
                    ) : null}
                    {paper.processing_status === "completed" ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={onReprocess}
                        className="min-h-10 rounded-md px-3 text-left text-sm font-medium text-[var(--desk-accent)] transition hover:bg-[var(--desk-surface-2)] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Re-read
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={onDelete}
                      className="min-h-10 rounded-md px-3 text-left text-sm font-medium text-[var(--desk-danger)] transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-red-950"
                    >
                      Delete permanently
                    </button>
                  </div>
                </details>
              ) : null}
            </div>
          </div>

          <div className="mt-3 flex flex-col gap-3 sm:mt-4 xl:flex-row xl:items-center xl:justify-between">
            <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-[var(--desk-muted)] sm:hidden">
              Dossier section
              <select
                value={activeTab}
                onChange={(event) =>
                  setActiveTab(event.target.value as DossierTab)
                }
                className="min-h-11 rounded-md border border-[var(--desk-border)] bg-[var(--desk-surface)] px-3 text-sm font-medium normal-case tracking-normal text-[var(--desk-ink)] outline-none focus:border-[var(--desk-accent)] focus:ring-2 focus:ring-teal-100 dark:focus:ring-teal-950"
              >
                {DOSSIER_TABS.map((tab) => (
                  <option key={tab.value} value={tab.value}>
                    {tab.label}
                  </option>
                ))}
              </select>
            </label>
            <nav
              aria-label="Dossier sections"
              role="tablist"
              className="hidden gap-2 sm:flex sm:flex-wrap"
            >
              {DOSSIER_TABS.map((tab, index) => (
                <button
                  key={tab.value}
                  ref={(element) => {
                    tabRefs.current[index] = element;
                  }}
                  type="button"
                  role="tab"
                  id={`dossier-tab-${tab.value}`}
                  aria-selected={activeTab === tab.value}
                  aria-controls={`dossier-panel-${tab.value}`}
                  tabIndex={activeTab === tab.value ? 0 : -1}
                  onClick={() => setActiveTab(tab.value)}
                  onKeyDown={(event) => handleTabKeyDown(event, index)}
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

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <span className="text-xs font-semibold uppercase tracking-wide text-[var(--desk-muted)]">
                Explanation lens
              </span>
              <div
                role="group"
                aria-label="Explanation lens"
                className="grid w-full grid-cols-3 rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface-2)] p-1 sm:inline-flex sm:w-fit"
              >
                {COMPLEXITY_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={complexityMode === option.value}
                    onClick={() => setComplexityMode(option.value)}
                    className={`min-h-8 rounded-md px-3 text-sm font-medium transition ${
                      complexityMode === option.value
                        ? "bg-[var(--desk-surface)] text-[var(--desk-ink)] shadow-sm"
                        : "text-[var(--desk-muted)] hover:bg-[var(--desk-surface)]/70"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5 sm:py-6">
          <div
            role="tabpanel"
            id={`dossier-panel-${activeTab}`}
            aria-labelledby={`dossier-tab-${activeTab}`}
            tabIndex={0}
            className="mx-auto max-w-4xl outline-none"
          >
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
              <DossierDetails paper={paper} source={source} />
            ) : null}
          </div>
        </div>

        <footer className="shrink-0 border-t border-[var(--desk-border)] bg-[var(--desk-surface)]/95 px-4 py-3 backdrop-blur sm:px-5">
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

function DossierDetails({ paper, source }: { paper: Paper; source: string }) {
  const details = [
    { label: "Added", value: formatDate(paper.created_at) },
    { label: "Source", value: source },
    { label: "Source ID", value: paper.source_paper_id ?? paper.arxiv_id },
    { label: "Job Status", value: formatLabel(paper.latest_job?.status) },
    { label: "Tries", value: getDetailRetryLabel(paper) },
    {
      label: "Model",
      value:
        paper.processing_status === "completed"
          ? formatModelName(paper.processing_model)
          : "Pending completion",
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
