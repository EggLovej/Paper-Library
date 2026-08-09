"use client";

import { useCallback, useEffect, useState } from "react";

import { requestJson } from "./api-client";
import type { ActivityData, ActivityState } from "./types";

export function useActivity({ enabled }: { enabled: boolean }) {
  const [activityState, setActivityState] = useState<ActivityState>({
    status: "idle",
    activity: null,
  });

  const loadActivity = useCallback(async () => {
    if (!enabled) {
      return;
    }

    setActivityState((current) => ({
      status: "loading",
      activity: current.activity,
    }));

    try {
      const result = await requestJson<unknown>(
        "/api/activity",
        undefined,
        "Activity could not be loaded.",
      );

      if (!isActivityData(result)) {
        setActivityState({
          status: "error",
          activity: null,
          message: "Activity could not be loaded.",
        });
        return;
      }

      setActivityState({
        status: "ready",
        activity: result,
      });
    } catch (error) {
      setActivityState({
        status: "error",
        activity: null,
        message:
          error instanceof Error
            ? error.message
            : "Could not reach the activity endpoint.",
      });
    }
  }, [enabled]);

  const clearActivity = useCallback(() => {
    setActivityState({ status: "idle", activity: null });
  }, []);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const timeout = window.setTimeout(() => {
      void loadActivity();
    }, 0);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [enabled, loadActivity]);

  return {
    activityState,
    clearActivity,
    loadActivity,
  };
}

function isActivityData(value: unknown): value is ActivityData {
  return (
    typeof value === "object" &&
    value !== null &&
    "summary" in value &&
    "ingestedMessages" in value &&
    "jobs" in value &&
    "emailReports" in value &&
    "auditEvents" in value
  );
}
