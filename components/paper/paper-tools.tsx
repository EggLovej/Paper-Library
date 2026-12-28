"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { analyzePaper, retryPaper, tossPaper } from "@/app/(main)/paper-actions";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import type { ActionFailure, ActionResult } from "@/lib/auth/owner-action";
import type { PaperOwnerView } from "@/lib/paper/load";

// The owner's tools for a paper, below everything there is to read: have a
// model analyse it again, try a failed read once more, or toss the paper.

type OpenSheet = "analyze" | "toss" | null;

export function PaperTools({
  paperId,
  arxivId,
  title,
  state,
  owner,
}: {
  paperId: string;
  arxivId: string;
  title: string;
  state: "ready" | "in_progress" | "failed";
  owner: PaperOwnerView;
}) {
  const router = useRouter();
  const [sheet, setSheet] = useState<OpenSheet>(null);
  const [isWorking, startWork] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);
  const usable = owner.models.filter((model) => model.available);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const modelId =
    chosenId ?? (usable.find((model) => model.isDefault) ?? usable[0])?.id ?? null;

  function close() {
    setSheet(null);
    setProblem(null);
  }

  function run(action: () => Promise<ActionResult | ActionFailure>) {
    setProblem(null);
    startWork(async () => {
      const result = await action();

      if (result.ok) {
        setSheet(null);
        return;
      }

      if (result.reason === "signed_out") {
        router.push(`/login?next=/paper/${arxivId}`);
        return;
      }

      setProblem(
        result.message ??
          (result.reason === "not_found"
            ? "This paper is no longer in the library."
            : "That did not work. Try again."),
      );
    });
  }

  return (
    <section aria-label="Tools" className="mt-8 border-t border-line pt-5">
      {/* A failed attempt at another analysis leaves what was there. */}
      {owner.processingError ? (
        <p className="mb-4 max-w-[68ch] text-sm leading-relaxed text-muted">
          <span className="text-ink">
            {state === "failed"
              ? "The paper could not be read. "
              : "The last analysis failed, and what was here before is unchanged. "}
          </span>
          {owner.processingError}
          {owner.job && owner.job.attempts > 1
            ? ` (${owner.job.attempts} tries)`
            : ""}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {state === "failed" ? (
          <Button
            size="small"
            disabled={isWorking}
            onClick={() => run(() => retryPaper(paperId))}
          >
            Try again
          </Button>
        ) : null}
        {state !== "in_progress" ? (
          <Button
            size="small"
            disabled={isWorking || usable.length === 0}
            onClick={() => setSheet("analyze")}
          >
            Analyze again
          </Button>
        ) : null}
        <Button
          size="small"
          disabled={isWorking}
          onClick={() => setSheet("toss")}
        >
          Toss
        </Button>
      </div>

      {usable.length === 0 && state !== "in_progress" ? (
        <p className="mt-3 text-sm text-muted">
          No model has its API key set, so the paper cannot be analysed again.
        </p>
      ) : null}

      {problem && sheet === null ? (
        <p role="alert" className="mt-3 text-sm">
          {problem}
        </p>
      ) : null}

      <Sheet open={sheet === "analyze"} title="Analyze again" onClose={close}>
        <p className="text-[15px] leading-relaxed text-muted">
          The model reads the paper again and writes a new brief. It takes a
          few minutes. Your decision about the paper stays.
        </p>
        <fieldset className="mt-4 flex flex-col gap-2">
          <legend className="sr-only">Model</legend>
          {owner.models.map((model) => (
            <label
              key={model.id}
              className={`flex items-center gap-3 rounded-[14px] border px-4 py-3 text-[15px] ${
                model.id === modelId ? "border-ink" : "border-line"
              } ${model.available ? "" : "text-muted"}`}
            >
              <input
                type="radio"
                name="model"
                value={model.id}
                checked={model.id === modelId}
                disabled={!model.available}
                onChange={() => setChosenId(model.id)}
                className="accent-ink"
              />
              <span className="flex-1 font-medium">{model.label}</span>
              <span className="text-sm text-muted">
                {model.available
                  ? model.replaces
                    ? "Replaces its brief"
                    : "Adds a brief"
                  : "No API key"}
              </span>
            </label>
          ))}
        </fieldset>
        <p aria-live="polite" className="mt-2 min-h-5 text-sm">
          {sheet === "analyze" ? problem : null}
        </p>
        <Button
          variant="filled"
          disabled={isWorking || modelId === null}
          onClick={() => {
            if (modelId) {
              run(() => analyzePaper(paperId, modelId));
            }
          }}
          className="mt-2 w-full"
        >
          {isWorking ? "Starting" : "Analyze"}
        </Button>
      </Sheet>

      <Sheet open={sheet === "toss"} title="Toss this paper?" onClose={close}>
        <p className="text-[15px] leading-relaxed text-muted">
          <span className="text-ink">{title}</span> is deleted from the library
          with its brief, and Scholar Inbox is told you are not interested.
          This cannot be undone. To keep the paper out of your way without
          deleting it, skip it.
        </p>
        <p aria-live="polite" className="mt-2 min-h-5 text-sm">
          {sheet === "toss" ? problem : null}
        </p>
        <div className="mt-2 flex gap-2">
          <Button onClick={close} className="flex-1">
            Keep it
          </Button>
          <Button
            variant="filled"
            disabled={isWorking}
            onClick={() => run(() => tossPaper(paperId))}
            className="flex-1"
          >
            {isWorking ? "Tossing" : "Toss"}
          </Button>
        </div>
      </Sheet>
    </section>
  );
}
