"use client";

import { useEffect, useState } from "react";

import { describePaperSync, type PaperSyncInfo } from "@/lib/scholar-inbox/status";

const TONE_CLASSES = {
  good: "bg-emerald-50 text-emerald-800 ring-emerald-200 dark:bg-emerald-950 dark:text-emerald-200 dark:ring-emerald-900",
  neutral:
    "bg-[var(--desk-surface-2)] text-[var(--desk-muted)] ring-[var(--desk-border)]",
  bad: "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950 dark:text-amber-200 dark:ring-amber-900",
};

// Says how a paper's verdict stands at Scholar Inbox: on its way, sent, or
// why it was not sent. The minutes count down while the chip is on screen.
export function ScholarInboxChip({ info }: { info: PaperSyncInfo }) {
  const [now, setNow] = useState(() => new Date());
  const isCountingDown = info.status === "waiting";

  useEffect(() => {
    if (!isCountingDown) {
      return;
    }

    const interval = window.setInterval(() => setNow(new Date()), 20_000);

    return () => {
      window.clearInterval(interval);
    };
  }, [isCountingDown]);

  const described = describePaperSync(info, now);

  if (!described) {
    return null;
  }

  return (
    <span
      title={described.detail}
      className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${TONE_CLASSES[described.tone]}`}
    >
      Scholar Inbox: {described.label}
    </span>
  );
}
