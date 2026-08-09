"use client";

import { useEffect, useState } from "react";

import { AdminPanel } from "./admin-panel";
import { ActivityView } from "./activity-view";
import { DirectoryBrowser, DirectoryControls } from "./directory-browser";
import { PaperDetailPanel } from "./paper-detail-panel";
import {
  getResultSummary,
  getViewTitle,
} from "./paper-selectors";
import { PaperTable } from "./paper-table";
import { RATING_OPTIONS, getPaperTitle } from "./paper-ui";
import { ProcessStatus } from "./process-status";
import { SavedProjectsView } from "./saved-projects-view";
import { SidebarNavigation } from "./sidebar-navigation";
import { useActivity } from "./use-activity";
import { useAdminSession } from "./use-admin-session";
import { usePaperDossier } from "./use-paper-dossier";
import { usePaperMutations } from "./use-paper-mutations";
import { usePaperNavigation } from "./use-paper-navigation";
import { usePapers } from "./use-papers";
import { useProcessingControls } from "./use-processing-controls";
import { useSavedProjects } from "./use-saved-projects";
import type { RatingFilter, SubmitState } from "./types";

export function PaperLibraryClient() {
  const [submitState, setSubmitState] = useState<SubmitState>({
    status: "idle",
  });
  const {
    adminPassword,
    authMessage,
    handleLogin,
    handleLogout,
    isAdmin,
    isAuthBusy,
    isSessionReady,
    setAdminPassword,
  } = useAdminSession();
  const {
    clearAdminPaperData,
    loadPapers,
    papersState,
    setPapersState,
  } = usePapers({ isAdmin, isSessionReady });
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [isThemeChanging, setIsThemeChanging] = useState(false);
  const {
    busyProjectIds,
    busyProjectIdeaTexts,
    deleteProjectIdea,
    saveProjectIdea,
    savedProjects,
    setSavedProjects,
  } = useSavedProjects({ isAdmin, setSubmitState });
  const {
    authorFilter,
    clearFilters,
    directoryLayout,
    directorySort,
    hasFilters,
    isPaperView,
    modelFilter,
    paperCounts: navigationCounts,
    ratingFilter,
    searchQuery,
    setDirectoryLayout,
    setDirectorySort,
    setRatingFilter,
    setSearchQuery,
    setViewMode,
    showAuthorPapers,
    showModelPapers,
    viewMode,
    visibleAuthorItems,
    visibleModelItems,
    visiblePapers,
    visibleProjects,
  } = usePaperNavigation({ papersState, savedProjects });
  const {
    hasNextPaper,
    hasPreviousPaper,
    selectNextPaper,
    selectedPaper,
    selectedPaperId,
    selectPreviousPaper,
    setSelectedPaperId,
  } = usePaperDossier({ papers: papersState.papers, visiblePapers });
  const { activityState, clearActivity, loadActivity } = useActivity({
    enabled: isAdmin && viewMode === "activity",
  });
  const paperCounts = {
    ...navigationCounts,
    activity: activityState.activity?.summary.openIssueCount ?? 0,
  };
  const { processState, runProcessingQueue, scheduleProcessingQueue } =
    useProcessingControls({ isAdmin, loadPapers });
  const {
    busyPaperIds,
    deletePaper,
    handleSubmit,
    reprocessPaper,
    resendReportEmail,
    retryPaper,
    setUrl,
    updatePaperRating,
    url,
  } = usePaperMutations({
    isAdmin,
    loadActivity,
    loadPapers,
    scheduleProcessingQueue,
    setPapersState,
    setSavedProjects,
    setSelectedPaperId,
    setSubmitState,
  });

  useEffect(() => {
    if (submitState.status !== "success") {
      return;
    }

    const timeout = window.setTimeout(() => {
      setSubmitState({ status: "idle" });
    }, 7000);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [submitState.status]);

  function toggleTheme() {
    setIsThemeChanging(true);
    setIsDarkMode((current) => !current);

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setIsThemeChanging(false);
      });
    });
  }

  return (
    <div
      className={`${isDarkMode ? "dark" : ""} ${
        isThemeChanging ? "theme-changing" : ""
      }`}
    >
      <div className="paper-app min-h-screen px-3 py-3 text-[var(--desk-ink)] transition-colors sm:px-4 sm:py-6 lg:px-6">
        <div
          id="paper-library-content"
          className="mx-auto grid min-h-screen w-full max-w-[100rem] gap-3 sm:gap-5 lg:grid-cols-[15rem_minmax(0,1fr)]"
        >
          <SidebarNavigation
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            paperCounts={paperCounts}
          />

          <main className="min-w-0">
            <div className="flex flex-col gap-4 sm:gap-6">
              <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
                <label className="relative flex min-h-12 flex-1 items-center rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface)] shadow-sm">
                  <span className="pl-4 text-[var(--desk-muted)]">Search</span>
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder="papers, authors, arXiv IDs, keywords..."
                    className="min-h-12 min-w-0 flex-1 bg-transparent px-3 text-sm text-[var(--desk-ink)] outline-none placeholder:text-[var(--desk-muted)]"
                  />
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <AdminPanel
                    isAdmin={isAdmin}
                    isAuthBusy={isAuthBusy}
                    password={adminPassword}
                    authMessage={authMessage}
                    onPasswordChange={setAdminPassword}
                    onLogin={handleLogin}
                    onLogout={() =>
                      void handleLogout(() => {
                        clearAdminPaperData();
                        clearActivity();
                      })
                    }
                  />
                  <button
                    type="button"
                    onClick={toggleTheme}
                    className="flex h-10 w-10 items-center justify-center rounded-md border border-[var(--desk-border)] bg-[var(--desk-surface)] text-lg font-medium text-[var(--desk-ink)] transition hover:bg-[var(--desk-surface-2)]"
                    aria-label={
                      isDarkMode
                        ? "Switch to light mode"
                        : "Switch to dark mode"
                    }
                    title={isDarkMode ? "Light mode" : "Dark mode"}
                  >
                    {isDarkMode ? "☀" : "☾"}
                  </button>
                </div>
              </div>

              {isAdmin ? (
                <form
                  onSubmit={handleSubmit}
                  className="flex flex-col gap-4 rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface)] p-5 shadow-sm"
                >
                  <label
                    htmlFor="arxiv-url"
                    className="text-sm font-medium text-[var(--desk-ink)]"
                  >
                    Paper URL
                  </label>
                  <div className="flex flex-col gap-3 sm:flex-row">
                    <input
                      id="arxiv-url"
                      name="arxiv-url"
                      type="url"
                      value={url}
                      onChange={(event) => setUrl(event.target.value)}
                      placeholder="https://arxiv.org/abs/2401.12345 or Scholar Inbox link"
                      className="min-h-12 flex-1 rounded-md border border-[var(--desk-border)] bg-[var(--desk-bg)] px-4 text-base text-[var(--desk-ink)] outline-none transition placeholder:text-[var(--desk-muted)] focus:border-[var(--desk-accent)] focus:ring-2 focus:ring-teal-100 dark:focus:ring-teal-950"
                      required
                    />
                    <button
                      type="submit"
                      disabled={submitState.status === "submitting"}
                      className="min-h-12 rounded-md bg-[var(--desk-accent)] px-5 text-base font-medium text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {submitState.status === "submitting"
                        ? "Adding"
                        : "Add paper"}
                    </button>
                  </div>
                  {submitState.status === "success" ? (
                    <p className="rounded-md bg-teal-50 px-4 py-3 text-sm text-teal-800 dark:bg-teal-950 dark:text-teal-200">
                      {submitState.message}
                    </p>
                  ) : null}
                  {submitState.status === "error" ? (
                    <p className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">
                      {submitState.message}
                    </p>
                  ) : null}
                </form>
              ) : null}

              <section className="flex flex-col gap-4">
                <div className="flex flex-col gap-3 rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface)] p-4 shadow-sm sm:gap-4 sm:p-5">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                    <div>
                      <h2 className="font-serif text-3xl font-semibold tracking-tight">
                        {getViewTitle(viewMode)}
                      </h2>
                      <p className="mt-1 text-sm text-[var(--desk-muted)]">
                        {getResultSummary({
                          viewMode,
                          papersState,
                          visiblePapersCount: visiblePapers.length,
                          visibleAuthorCount: visibleAuthorItems.length,
                          visibleModelCount: visibleModelItems.length,
                          visibleProjectCount: visibleProjects.length,
                        })}
                      </p>
                      {viewMode === "authors" || viewMode === "models" ? (
                        <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--desk-muted)]">
                          Personal interest uses only papers you have rated,
                          combining verdict strength with the number of papers.
                          Unrated papers are counted but do not affect the score.
                        </p>
                      ) : null}
                      {authorFilter || modelFilter || searchQuery.trim() ? (
                        <p className="mt-2 text-sm text-[var(--desk-muted)]">
                          {[
                            authorFilter ? `Author: ${authorFilter}` : null,
                            modelFilter ? `Model: ${modelFilter}` : null,
                            searchQuery.trim()
                              ? `Search: ${searchQuery.trim()}`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {viewMode === "authors" || viewMode === "models" ? (
                        <DirectoryControls
                          layout={directoryLayout}
                          sort={directorySort}
                          onLayoutChange={setDirectoryLayout}
                          onSortChange={setDirectorySort}
                        />
                      ) : null}
                      {isPaperView ? (
                        <label className="flex items-center gap-2 text-sm font-medium text-[var(--desk-muted)]">
                          Verdict
                          <select
                            value={ratingFilter}
                            onChange={(event) =>
                              setRatingFilter(
                                event.target.value as RatingFilter,
                              )
                            }
                            className="min-h-10 rounded-md border border-[var(--desk-border)] bg-[var(--desk-surface)] px-3 text-sm text-[var(--desk-ink)] outline-none transition focus:border-[var(--desk-accent)] focus:ring-2 focus:ring-teal-100 dark:focus:ring-teal-950"
                          >
                            <option value="any">Any verdict</option>
                            <option value="unrated">No verdict</option>
                            {RATING_OPTIONS.filter(
                              (option) => option.value,
                            ).map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : null}
                      {hasFilters ? (
                        <button
                          type="button"
                          onClick={clearFilters}
                          className="min-h-10 rounded-md border border-[var(--desk-border)] bg-[var(--desk-surface)] px-3 text-sm font-medium text-[var(--desk-ink)] transition hover:bg-[var(--desk-surface-2)]"
                        >
                          Clear
                        </button>
                      ) : null}
                      {isAdmin && isPaperView ? (
                        <button
                          type="button"
                          disabled={processState.status === "running"}
                          onClick={() =>
                            void runProcessingQueue({
                              limit: "all",
                              silent: false,
                            })
                          }
                          className="min-h-10 rounded-md border border-[var(--desk-accent)] bg-[var(--desk-surface)] px-4 text-sm font-medium text-[var(--desk-accent)] transition hover:bg-[var(--desk-surface-2)] disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {processState.status === "running"
                            ? "Summarizing"
                            : "Summarize"}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => {
                          if (viewMode === "activity") {
                            void loadActivity();
                          } else {
                            void loadPapers();
                          }
                        }}
                        className="min-h-10 rounded-md border border-[var(--desk-border)] bg-[var(--desk-surface)] px-4 text-sm font-medium text-[var(--desk-ink)] transition hover:bg-[var(--desk-surface-2)]"
                      >
                        Refresh
                      </button>
                    </div>
                  </div>
                  <ProcessStatus state={processState} />
                </div>

                {papersState.status === "error" ? (
                  <p className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
                    {papersState.message}
                  </p>
                ) : null}

                {viewMode === "authors" ? (
                  <DirectoryBrowser
                    emptyLabel="No authors match this search."
                    items={visibleAuthorItems}
                    layout={directoryLayout}
                    noun="paper"
                    onSelect={showAuthorPapers}
                  />
                ) : null}

                {viewMode === "models" ? (
                  <DirectoryBrowser
                    emptyLabel="No models match this search."
                    items={visibleModelItems}
                    layout={directoryLayout}
                    noun="paper"
                    onSelect={showModelPapers}
                  />
                ) : null}

                {viewMode === "projects" ? (
                  <SavedProjectsView
                    isAdmin={isAdmin}
                    projects={visibleProjects}
                    busyProjectIds={busyProjectIds}
                    onOpenPaper={setSelectedPaperId}
                    onDeleteProject={(projectId) =>
                      void deleteProjectIdea(projectId)
                    }
                  />
                ) : null}

                {viewMode === "activity" ? (
                  <ActivityView
                    isAdmin={isAdmin}
                    activityState={activityState}
                    papers={papersState.papers}
                    searchQuery={searchQuery}
                    busyPaperIds={busyPaperIds}
                    onRefresh={() => void loadActivity()}
                    onOpenPaper={setSelectedPaperId}
                    onResendReportEmail={(paperId) =>
                      void resendReportEmail(paperId)
                    }
                  />
                ) : null}

                {isPaperView ? (
                  <PaperTable
                    isAdmin={isAdmin}
                    papers={visiblePapers}
                    totalPaperCount={papersState.papers.length}
                    selectedPaperId={selectedPaperId}
                    busyPaperIds={busyPaperIds}
                    onSelectPaper={setSelectedPaperId}
                    onRatingChange={(paperId, rating) =>
                      void updatePaperRating(paperId, rating)
                    }
                    onDelete={(paperId, title) =>
                      void deletePaper(paperId, title)
                    }
                    onRetry={(paperId) => void retryPaper(paperId)}
                    onReprocess={(paperId) => void reprocessPaper(paperId)}
                  />
                ) : null}
              </section>
            </div>
          </main>

        </div>

        {selectedPaper ? (
          <PaperDetailPanel
              isAdmin={isAdmin}
              key={selectedPaper.id}
              paper={selectedPaper}
              isBusy={busyPaperIds.has(selectedPaper.id)}
              hasPrevious={hasPreviousPaper}
              hasNext={hasNextPaper}
              onClose={() => setSelectedPaperId(null)}
              onPrevious={selectPreviousPaper}
              onNext={selectNextPaper}
              onRatingChange={(rating) =>
                void updatePaperRating(selectedPaper.id, rating)
              }
              onDelete={() =>
                void deletePaper(selectedPaper.id, getPaperTitle(selectedPaper))
              }
              onRetry={() => void retryPaper(selectedPaper.id)}
              onReprocess={() => void reprocessPaper(selectedPaper.id)}
              onSaveProjectIdea={(ideaText) =>
                void saveProjectIdea(selectedPaper.id, ideaText)
              }
              savedProjectIdeas={savedProjects.filter(
                (project) => project.paper_id === selectedPaper.id,
              )}
              busyProjectIdeaTexts={busyProjectIdeaTexts}
          />
        ) : null}
      </div>
    </div>
  );
}
