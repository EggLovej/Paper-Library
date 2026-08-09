"use client";

import { useMemo, useState } from "react";

import {
  buildAuthorItems,
  buildModelItems,
  filterDirectoryItems,
  filterPapers,
  filterProjects,
} from "./paper-selectors";
import { isActivePaper, isInboxPaper } from "./paper-ui";
import type {
  DirectoryLayout,
  DirectorySort,
  PapersState,
  RatingFilter,
  SavedProjectIdea,
  ViewMode,
} from "./types";

export function usePaperNavigation({
  papersState,
  savedProjects,
}: {
  papersState: PapersState;
  savedProjects: SavedProjectIdea[];
}) {
  const [viewMode, setViewMode] = useState<ViewMode>("inbox");
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>("any");
  const [searchQuery, setSearchQuery] = useState("");
  const [authorFilter, setAuthorFilter] = useState<string | null>(null);
  const [modelFilter, setModelFilter] = useState<string | null>(null);
  const [directoryLayout, setDirectoryLayout] =
    useState<DirectoryLayout>("grid");
  const [directorySort, setDirectorySort] =
    useState<DirectorySort>("score");

  const authorItems = useMemo(
    () => buildAuthorItems(papersState.papers),
    [papersState.papers],
  );
  const modelItems = useMemo(
    () => buildModelItems(papersState.papers),
    [papersState.papers],
  );
  const paperCounts = useMemo(() => {
    const papers = papersState.papers;

    return {
      all: papers.length,
      inbox: papers.filter(isInboxPaper).length,
      active: papers.filter(isActivePaper).length,
      failed: papers.filter((paper) => paper.processing_status === "failed")
        .length,
      readingStack: papers.filter((paper) => paper.rating === "read_later")
        .length,
      tossPile: papers.filter((paper) => paper.rating === "not_interested")
        .length,
      authors: authorItems.length,
      models: modelItems.length,
      projects: savedProjects.length,
      activity: 0,
    };
  }, [
    authorItems.length,
    modelItems.length,
    papersState.papers,
    savedProjects.length,
  ]);
  const normalizedSearchQuery = searchQuery.trim().toLowerCase();
  const visibleAuthorItems = useMemo(
    () =>
      filterDirectoryItems({
        items: authorItems,
        searchQuery: viewMode === "authors" ? normalizedSearchQuery : "",
        sort: directorySort,
      }),
    [authorItems, directorySort, normalizedSearchQuery, viewMode],
  );
  const visibleModelItems = useMemo(
    () =>
      filterDirectoryItems({
        items: modelItems,
        searchQuery: viewMode === "models" ? normalizedSearchQuery : "",
        sort: directorySort,
      }),
    [directorySort, modelItems, normalizedSearchQuery, viewMode],
  );
  const visibleProjects = useMemo(
    () =>
      filterProjects({
        projects: savedProjects,
        searchQuery: viewMode === "projects" ? normalizedSearchQuery : "",
      }),
    [normalizedSearchQuery, savedProjects, viewMode],
  );
  const visiblePapers = useMemo(
    () =>
      filterPapers({
        authorFilter,
        modelFilter,
        papers: papersState.papers,
        ratingFilter,
        searchQuery: normalizedSearchQuery,
        viewMode,
      }),
    [
      authorFilter,
      modelFilter,
      normalizedSearchQuery,
      papersState.papers,
      ratingFilter,
      viewMode,
    ],
  );
  const isPaperView = ![
    "authors",
    "models",
    "projects",
    "activity",
  ].includes(viewMode);
  const hasFilters =
    viewMode !== "inbox" ||
    ratingFilter !== "any" ||
    searchQuery.trim().length > 0 ||
    Boolean(authorFilter) ||
    Boolean(modelFilter);

  function clearFilters() {
    setViewMode("inbox");
    setRatingFilter("any");
    setSearchQuery("");
    setAuthorFilter(null);
    setModelFilter(null);
  }

  function showAuthorPapers(author: string) {
    setAuthorFilter(author);
    setModelFilter(null);
    setRatingFilter("any");
    setViewMode("all");
  }

  function showModelPapers(model: string) {
    setModelFilter(model);
    setAuthorFilter(null);
    setRatingFilter("any");
    setViewMode("all");
  }

  return {
    authorFilter,
    clearFilters,
    directoryLayout,
    directorySort,
    hasFilters,
    isPaperView,
    modelFilter,
    paperCounts,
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
  };
}
