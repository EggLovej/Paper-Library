"use client";

import {
  type Dispatch,
  type FormEvent,
  type SetStateAction,
  useState,
} from "react";

import { requestJson } from "./api-client";
import type {
  Paper,
  PapersState,
  SavedProjectIdea,
  SubmitState,
} from "./types";

type PaperMutationResult = {
  paper?: Paper;
};

type PaperSubmissionResult = {
  arxivId?: string;
  status?: string;
};

export function usePaperMutations({
  isAdmin,
  loadActivity,
  loadPapers,
  scheduleProcessingQueue,
  setPapersState,
  setSavedProjects,
  setSelectedPaperId,
  setSubmitState,
}: {
  isAdmin: boolean;
  loadActivity: () => Promise<void>;
  loadPapers: (options?: { silent?: boolean }) => Promise<void>;
  scheduleProcessingQueue: () => void;
  setPapersState: Dispatch<SetStateAction<PapersState>>;
  setSavedProjects: Dispatch<SetStateAction<SavedProjectIdea[]>>;
  setSelectedPaperId: Dispatch<SetStateAction<string | null>>;
  setSubmitState: Dispatch<SetStateAction<SubmitState>>;
}) {
  const [url, setUrl] = useState("");
  const [busyPaperIds, setBusyPaperIds] = useState<Set<string>>(new Set());

  function setPaperBusy(paperId: string, isBusy: boolean) {
    setBusyPaperIds((current) => {
      const next = new Set(current);

      if (isBusy) {
        next.add(paperId);
      } else {
        next.delete(paperId);
      }

      return next;
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!isAdmin) {
      setSubmitState({
        status: "error",
        message: "Curator mode is required.",
      });
      return;
    }

    setSubmitState({ status: "submitting" });

    try {
      const result = await requestJson<PaperSubmissionResult>(
        "/api/papers",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: url.trim() }),
        },
        "The paper URL could not be submitted.",
      );

      setSubmitState({
        status: "success",
        message:
          result.status === "already_exists"
            ? `arXiv paper ${result.arxivId} is already in the library.`
            : `Accepted arXiv paper ${result.arxivId} for processing. Processing will start shortly.`,
      });
      setUrl("");
      await loadPapers();

      if (result.status === "accepted") {
        scheduleProcessingQueue();
      }
    } catch (error) {
      setSubmitState({
        status: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not reach the backend. Please try again.",
      });
    }
  }

  async function updatePaperRating(paperId: string, rating: string) {
    if (!isAdmin) {
      return;
    }

    setPaperBusy(paperId, true);

    try {
      const result = await requestJson<PaperMutationResult>(
        `/api/papers/${paperId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rating: rating || null }),
        },
        "The rating could not be updated.",
      );

      if (!result.paper) {
        throw new Error("The rating response did not include the paper.");
      }

      setPapersState((current) => ({
        ...current,
        papers: current.papers.map((paper) =>
          paper.id === paperId
            ? { ...paper, rating: result.paper?.rating }
            : paper,
        ),
      }));
    } catch (error) {
      setSubmitState({
        status: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not reach the backend. Please try again.",
      });
    } finally {
      setPaperBusy(paperId, false);
    }
  }

  async function deletePaper(paperId: string, title: string) {
    if (!isAdmin) {
      return;
    }

    if (
      !window.confirm(
        `Permanently delete "${title}" from ArXiv Sieve? This cannot be undone.`,
      )
    ) {
      return;
    }

    setPaperBusy(paperId, true);

    try {
      await requestJson(
        `/api/papers/${paperId}`,
        { method: "DELETE" },
        "The paper could not be deleted.",
      );
      setPapersState((current) => ({
        ...current,
        papers: current.papers.filter((paper) => paper.id !== paperId),
      }));
      setSavedProjects((current) =>
        current.filter((project) => project.paper_id !== paperId),
      );
      setSelectedPaperId((current) =>
        current === paperId ? null : current,
      );
    } catch (error) {
      setSubmitState({
        status: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not reach the backend. Please try again.",
      });
    } finally {
      setPaperBusy(paperId, false);
    }
  }

  async function queuePaper(paperId: string, mode: "retry" | "reprocess") {
    if (!isAdmin) {
      return;
    }

    setPaperBusy(paperId, true);

    try {
      const result = await requestJson<PaperMutationResult>(
        `/api/papers/${paperId}/${mode}`,
        { method: "POST" },
        "The paper could not be queued again.",
      );

      if (!result.paper) {
        throw new Error("The queue response did not include the paper.");
      }

      setPapersState((current) => ({
        ...current,
        papers: current.papers.map((paper) =>
          paper.id === paperId ? { ...paper, ...result.paper } : paper,
        ),
      }));
      setSubmitState({
        status: "success",
        message:
          mode === "retry"
            ? "The paper was queued for retry."
            : "The paper was queued for reprocessing.",
      });
    } catch (error) {
      setSubmitState({
        status: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not reach the backend. Please try again.",
      });
    } finally {
      setPaperBusy(paperId, false);
    }
  }

  async function resendReportEmail(paperId: string) {
    if (!isAdmin) {
      return;
    }

    setPaperBusy(paperId, true);
    setSubmitState({ status: "submitting" });

    try {
      const result = await requestJson<{
        paper?: Partial<Paper> & { id: string };
      }>(
        `/api/papers/${paperId}/report-email/resend`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        },
        "The report email could not be resent.",
      );

      if (result.paper) {
        setPapersState((current) => ({
          ...current,
          papers: current.papers.map((paper) =>
            paper.id === paperId ? { ...paper, ...result.paper } : paper,
          ),
        }));
      }

      setSubmitState({ status: "success", message: "Report email sent." });
      await Promise.all([loadPapers({ silent: true }), loadActivity()]);
    } catch (error) {
      setSubmitState({
        status: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not reach the email resend endpoint.",
      });
      await loadActivity();
    } finally {
      setPaperBusy(paperId, false);
    }
  }

  return {
    busyPaperIds,
    deletePaper,
    handleSubmit,
    reprocessPaper: (paperId: string) => queuePaper(paperId, "reprocess"),
    resendReportEmail,
    retryPaper: (paperId: string) => queuePaper(paperId, "retry"),
    setUrl,
    updatePaperRating,
    url,
  };
}
