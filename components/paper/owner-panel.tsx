"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { markPaperRead, setPaperVerdict } from "@/app/(main)/paper-actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/status-pill";
import { formatDay } from "@/lib/library/papers";
import type { PaperOwnerView } from "@/lib/paper/load";
import { LABEL_NAMES } from "@/lib/triage/cards";

import { useLens } from "./lens";
import { ScholarInboxChip } from "./scholar-inbox-chip";

// The owner's part of a paper's page: where the paper stands, why it was
// judged the way it was, and the decision.

type Verdict = "save" | "skip" | "later" | "clear";

const FAILURES = {
  not_found: "This paper is no longer in the library.",
  failed: "That could not be saved. Try again.",
};

function describeStanding(owner: PaperOwnerView) {
  if (owner.status === "saved") {
    return owner.readAt
      ? `On your reading list. Read on ${formatDay(owner.readAt)}.`
      : "On your reading list.";
  }

  if (owner.status === "skipped") {
    return "You skipped this paper.";
  }

  if (owner.status === "later") {
    return `Put off. It is back in Triage on ${formatDay(owner.snoozedUntil)}.`;
  }

  if (owner.status === "in_progress") {
    return "This paper is being read. You can decide now or once its brief is here.";
  }

  if (owner.status === "failed") {
    return "This paper could not be read, so there is no brief to judge it by.";
  }

  return "Waiting for your decision.";
}

export function OwnerPanel({
  paperId,
  arxivId,
  owner,
}: {
  paperId: string;
  arxivId: string;
  owner: PaperOwnerView;
}) {
  const router = useRouter();
  const { plain } = useLens();
  const [isWorking, startWork] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);
  const reason = (plain && owner.reasonPlain) || owner.reason;

  function run(
    action: () => Promise<
      { ok: true } | { ok: false; reason: "signed_out" | "not_found" | "failed" }
    >,
  ) {
    setProblem(null);
    startWork(async () => {
      const result = await action();

      if (result.ok) {
        return;
      }

      if (result.reason === "signed_out") {
        router.push(`/login?next=/paper/${arxivId}`);
        return;
      }

      setProblem(FAILURES[result.reason]);
    });
  }

  function decide(verdict: Verdict) {
    run(() => setPaperVerdict(paperId, verdict));
  }

  return (
    <Card variant="focus" className="p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill status={owner.status} />
        {owner.sync ? <ScholarInboxChip info={owner.sync} /> : null}
        {owner.label ? (
          <span className="text-sm text-muted">
            Judged: {LABEL_NAMES[owner.label]}
            {owner.score ? `, ${owner.score}/5` : ""}
          </span>
        ) : null}
      </div>

      {reason ? (
        <p className="mt-4 max-w-[68ch] text-[15px] leading-[1.65]">
          <mark className="bg-mark box-decoration-clone px-1 py-0.5 text-mark-ink">
            {reason}
          </mark>
        </p>
      ) : null}

      <p className="mt-4 text-[15px] text-muted">{describeStanding(owner)}</p>

      <div className="mt-4 flex flex-wrap gap-2">
        {owner.status === "saved" ? (
          <>
            <Button
              variant={owner.readAt ? "outline" : "filled"}
              disabled={isWorking}
              onClick={() =>
                run(() => markPaperRead(paperId, owner.readAt === null))
              }
            >
              {owner.readAt ? "Mark as unread" : "Mark as read"}
            </Button>
            <Button disabled={isWorking} onClick={() => decide("clear")}>
              Take back
            </Button>
          </>
        ) : owner.status === "skipped" ? (
          <>
            <Button disabled={isWorking} onClick={() => decide("save")}>
              Save instead
            </Button>
            <Button disabled={isWorking} onClick={() => decide("clear")}>
              Take back
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="filled"
              disabled={isWorking}
              onClick={() => decide("save")}
              className="min-w-28"
            >
              Save
            </Button>
            <Button disabled={isWorking} onClick={() => decide("skip")}>
              Skip
            </Button>
            {owner.status === "waiting" ? (
              <Button disabled={isWorking} onClick={() => decide("later")}>
                Later
              </Button>
            ) : null}
            {owner.status === "later" ? (
              <Button disabled={isWorking} onClick={() => decide("clear")}>
                Bring back now
              </Button>
            ) : null}
          </>
        )}
      </div>

      {problem ? (
        <p role="alert" className="mt-3 text-sm">
          {problem}
        </p>
      ) : null}
    </Card>
  );
}
