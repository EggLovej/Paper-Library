"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { requestJson } from "./api-client";
import { isActivePaper } from "./paper-ui";
import type { Paper, PapersState } from "./types";

type PapersPage = {
  papers?: Paper[];
  pagination?: {
    hasMore?: boolean;
    nextCursor?: string | null;
  };
};

export function getPublicPaperSnapshot(paper: Paper): Paper {
  const publicPaper = { ...paper };

  delete publicPaper.processing_error;
  delete publicPaper.source;
  delete publicPaper.source_paper_id;
  delete publicPaper.source_message_id;
  delete publicPaper.report_email_sent_at;
  delete publicPaper.report_email_error;

  if (publicPaper.latest_job) {
    publicPaper.latest_job = { ...publicPaper.latest_job };
    delete publicPaper.latest_job.last_error;
  }

  return publicPaper;
}

export function usePapers({
  isAdmin,
  isSessionReady,
}: {
  isAdmin: boolean;
  isSessionReady: boolean;
}) {
  const [papersState, setPapersState] = useState<PapersState>({
    status: "loading",
    papers: [],
  });
  const requestIdRef = useRef(0);

  const clearAdminPaperData = useCallback(() => {
    requestIdRef.current += 1;
    setPapersState((current) => ({
      ...current,
      papers: current.papers.map(getPublicPaperSnapshot),
    }));
  }, []);

  const fetchPage = useCallback(
    async (cursor: string | null) => {
      const searchParams = new URLSearchParams({ limit: "50" });

      if (cursor) {
        searchParams.set("cursor", cursor);
      }

      const result = await requestJson<PapersPage>(
        `/api/papers?${searchParams.toString()}`,
        undefined,
        "The papers could not be loaded.",
      );
      const papers = result.papers ?? [];

      return {
        papers: isAdmin ? papers : papers.map(getPublicPaperSnapshot),
        hasMore: Boolean(result.pagination?.hasMore),
        nextCursor: result.pagination?.nextCursor ?? null,
      };
    },
    [isAdmin],
  );

  const loadPapers = useCallback(
    async (options?: { silent?: boolean }) => {
      const requestId = requestIdRef.current + 1;
      requestIdRef.current = requestId;
      const loadedPapers: Paper[] = [];
      const seenCursors = new Set<string>();

      if (!options?.silent) {
        setPapersState((current) => ({
          status: "loading",
          papers: current.papers,
        }));
      }

      try {
        let cursor: string | null = null;

        while (true) {
          const page = await fetchPage(cursor);

          if (requestIdRef.current !== requestId) {
            return;
          }

          loadedPapers.push(...page.papers);
          setPapersState({
            status: page.hasMore ? "loading" : "ready",
            papers: [...loadedPapers],
          });

          if (!page.hasMore) {
            return;
          }

          if (!page.nextCursor || seenCursors.has(page.nextCursor)) {
            throw new Error("The papers endpoint returned an invalid cursor.");
          }

          seenCursors.add(page.nextCursor);
          cursor = page.nextCursor;
        }
      } catch (error) {
        if (requestIdRef.current !== requestId) {
          return;
        }

        setPapersState({
          status: "error",
          papers: loadedPapers,
          message:
            error instanceof Error
              ? error.message
              : "Could not reach the backend.",
        });
      }
    },
    [fetchPage],
  );

  useEffect(() => {
    if (!isSessionReady) {
      return;
    }

    const timeout = window.setTimeout(() => {
      void loadPapers({ silent: true });
    }, 0);

    return () => window.clearTimeout(timeout);
  }, [isAdmin, isSessionReady, loadPapers]);

  useEffect(() => {
    if (!papersState.papers.some(isActivePaper)) {
      return;
    }

    const timeout = window.setTimeout(() => {
      void loadPapers({ silent: true });
    }, 15_000);

    return () => window.clearTimeout(timeout);
  }, [loadPapers, papersState.papers]);

  return {
    clearAdminPaperData,
    loadPapers,
    papersState,
    setPapersState,
  };
}
