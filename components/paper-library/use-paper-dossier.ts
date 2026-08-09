"use client";

import { useState } from "react";

import type { Paper } from "./types";

export function usePaperDossier({
  papers,
  visiblePapers,
}: {
  papers: Paper[];
  visiblePapers: Paper[];
}) {
  const [selectedPaperId, setSelectedPaperId] = useState<string | null>(() => {
    if (typeof window === "undefined") {
      return null;
    }

    return new URL(window.location.href).searchParams.get("paper");
  });
  const selectedPaper =
    papers.find((paper) => paper.id === selectedPaperId) ?? null;
  const selectedVisibleIndex = selectedPaperId
    ? visiblePapers.findIndex((paper) => paper.id === selectedPaperId)
    : -1;
  const hasPreviousPaper = selectedVisibleIndex > 0;
  const hasNextPaper =
    selectedVisibleIndex >= 0 && selectedVisibleIndex < visiblePapers.length - 1;

  function selectPreviousPaper() {
    if (hasPreviousPaper) {
      setSelectedPaperId(visiblePapers[selectedVisibleIndex - 1].id);
    }
  }

  function selectNextPaper() {
    if (hasNextPaper) {
      setSelectedPaperId(visiblePapers[selectedVisibleIndex + 1].id);
    }
  }

  return {
    hasNextPaper,
    hasPreviousPaper,
    selectNextPaper,
    selectedPaper,
    selectedPaperId,
    selectPreviousPaper,
    setSelectedPaperId,
  };
}
