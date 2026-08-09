"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { requestJson } from "./api-client";
import { AUTO_PROCESS_DELAY_MS } from "./paper-ui";
import type { ProcessState } from "./types";

const MAX_MANUAL_QUEUE_REQUESTS = 100;

export function useProcessingControls({
  isAdmin,
  loadPapers,
}: {
  isAdmin: boolean;
  loadPapers: (options?: { silent?: boolean }) => Promise<void>;
}) {
  const [processState, setProcessState] = useState<ProcessState>({
    status: "idle",
  });
  const autoProcessTimeoutRef = useRef<number | null>(null);

  const runProcessingQueue = useCallback(
    async (options?: { limit?: number | "all"; silent?: boolean }) => {
      if (!isAdmin) {
        setProcessState({
          status: "error",
          message: "Curator mode is required.",
        });
        return;
      }

      if (processState.status === "running") {
        return;
      }

      setProcessState({
        status: "running",
        message: options?.silent
          ? "Summarizing the queued paper..."
          : "Summarizing queued papers...",
      });

      try {
        const processAll = options?.limit === "all";
        let processed = 0;
        let requests = 0;
        let queueDrained = false;

        while (requests < MAX_MANUAL_QUEUE_REQUESTS) {
          const result = await requestJson<{ processed?: number }>(
            "/api/jobs/process?limit=1",
            { method: "POST" },
            "The processing queue could not be run.",
          );
          const batchProcessed = result.processed ?? 0;
          processed += batchProcessed;
          requests += 1;
          queueDrained = batchProcessed === 0;

          if (!processAll || queueDrained) {
            break;
          }

          setProcessState({
            status: "running",
            message: `Processed ${processed} queued paper${
              processed === 1 ? "" : "s"
            }; checking for more...`,
          });
        }

        setProcessState({
          status: "success",
          message:
            processed > 0
              ? queueDrained || !processAll
                ? `Processed ${processed} queued paper${
                    processed === 1 ? "" : "s"
                  }.`
                : `Processed ${processed} papers. Run the queue again to continue.`
              : "No ready papers in the queue.",
        });
        await loadPapers({ silent: true });
      } catch (error) {
        setProcessState({
          status: "error",
          message:
            error instanceof Error
              ? error.message
              : "Could not reach the job processor.",
        });
      }
    },
    [isAdmin, loadPapers, processState.status],
  );

  const scheduleProcessingQueue = useCallback(() => {
    if (autoProcessTimeoutRef.current !== null) {
      window.clearTimeout(autoProcessTimeoutRef.current);
    }

    autoProcessTimeoutRef.current = window.setTimeout(() => {
      autoProcessTimeoutRef.current = null;
      void runProcessingQueue({ limit: 1, silent: true });
    }, AUTO_PROCESS_DELAY_MS);
  }, [runProcessingQueue]);

  useEffect(() => {
    return () => {
      if (autoProcessTimeoutRef.current !== null) {
        window.clearTimeout(autoProcessTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (processState.status !== "success") {
      return;
    }

    const timeout = window.setTimeout(() => {
      setProcessState({ status: "idle" });
    }, 7000);

    return () => window.clearTimeout(timeout);
  }, [processState.status]);

  return {
    processState,
    runProcessingQueue,
    scheduleProcessingQueue,
  };
}
