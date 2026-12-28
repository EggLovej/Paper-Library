"use client";

import { useEffect, useState } from "react";

import { Pill } from "@/components/ui/pill";
import { describePaperSync, type PaperSyncInfo } from "@/lib/scholar-inbox/status";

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
    <span title={described.detail} className="inline-flex">
      <Pill tone={described.tone === "bad" ? "outline" : "grey"}>
        Scholar Inbox: {described.label}
      </Pill>
    </span>
  );
}
