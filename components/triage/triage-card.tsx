import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CaveatIcon, EvidenceIcon } from "@/components/ui/icons";
import { Pill } from "@/components/ui/pill";
import { LABEL_NAMES, type TriageCard } from "@/lib/triage/cards";
import type { DeckAction } from "@/lib/triage/deck";

// One paper, with everything a decision needs: how much it deserves the
// owner's attention and why, what it found, the result that supports it and
// the main reason for doubt.

const LABEL_TONES = { read: "mark", skim: "outline", skip: "grey" } as const;

function Key({ children }: { children: ReactNode }) {
  return (
    <kbd className="hidden rounded border border-line px-1 font-ui text-[11px] sm:inline">
      {children}
    </kbd>
  );
}

function NoteLine({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <p className="flex gap-2.5 text-sm leading-relaxed">
      <span className="mt-[3px] text-muted">{icon}</span>
      <span>{children}</span>
    </p>
  );
}

export function TriageCardView({
  card,
  detailsOpen,
  onDecide,
  onToggleDetails,
  children,
}: {
  card: TriageCard;
  detailsOpen: boolean;
  onDecide(action: DeckAction): void;
  onToggleDetails(): void;
  // The details, when they are open.
  children?: ReactNode;
}) {
  return (
    <Card variant="focus" className="p-6">
      <article aria-labelledby="triage-title">
        <div className="flex items-center justify-between gap-3">
          {card.label ? (
            <Pill tone={LABEL_TONES[card.label]}>
              {LABEL_NAMES[card.label]}
              {card.score ? ` · ${card.score}/5` : ""}
            </Pill>
          ) : (
            <Pill tone="grey">Not scored</Pill>
          )}
          <span className="text-xs text-muted">arXiv {card.arxivId}</span>
        </div>

        <h1
          id="triage-title"
          className="mt-4 text-[27px] leading-[1.15] font-medium tracking-[-0.015em] text-balance"
        >
          {card.title}
        </h1>
        {card.authors ? (
          <p className="mt-2 text-sm text-muted">{card.authors}</p>
        ) : null}

        {card.why ? (
          <p className="mt-4 text-[15px] leading-[1.65]">
            <mark className="bg-mark box-decoration-clone px-1 py-0.5 text-mark-ink">
              {card.why}
            </mark>
          </p>
        ) : null}

        {card.tldr ? (
          <p className="mt-4 text-base leading-relaxed">{card.tldr}</p>
        ) : (
          <p className="mt-4 text-base leading-relaxed text-muted">
            This paper has no summary yet.
          </p>
        )}

        {card.evidence || card.caveat ? (
          <div className="mt-4 flex flex-col gap-2.5">
            {card.evidence ? (
              <NoteLine icon={<EvidenceIcon />}>
                <span className="sr-only">Evidence: </span>
                {card.evidence.text}
                {card.evidence.where ? (
                  <span className="text-muted"> ({card.evidence.where})</span>
                ) : null}
              </NoteLine>
            ) : null}
            {card.caveat ? (
              <NoteLine icon={<CaveatIcon />}>
                <span className="sr-only">Caveat: </span>
                {card.caveat}
              </NoteLine>
            ) : null}
          </div>
        ) : null}
      </article>

      <div className="mt-6 grid grid-cols-2 gap-2 sm:flex">
        <Button
          variant="filled"
          className="col-span-2 sm:flex-[1.5]"
          onClick={() => onDecide("save")}
        >
          Save
        </Button>
        <Button className="sm:flex-1" onClick={() => onDecide("skip")}>
          Skip
        </Button>
        <Button className="sm:flex-1" onClick={() => onDecide("later")}>
          Later
        </Button>
      </div>

      <p className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-muted">
        <span className="hidden items-center gap-1.5 sm:inline-flex">
          <Key>S</Key> save
        </span>
        <span className="hidden items-center gap-1.5 sm:inline-flex">
          <Key>X</Key> skip
        </span>
        <span className="hidden items-center gap-1.5 sm:inline-flex">
          <Key>L</Key> later
        </span>
        <a
          href={card.pdfUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 underline-offset-4 hover:text-ink hover:underline"
        >
          <Key>O</Key> PDF
        </a>
        <button
          type="button"
          aria-expanded={detailsOpen}
          onClick={onToggleDetails}
          className="inline-flex items-center gap-1.5 underline-offset-4 hover:text-ink hover:underline"
        >
          <Key>D</Key> {detailsOpen ? "Hide details" : "Details"}
        </button>
      </p>

      {children}
    </Card>
  );
}
