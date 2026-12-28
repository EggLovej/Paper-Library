"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  decidePaper,
  openPaperDetails,
  type DecisionResult,
} from "@/app/(main)/triage/actions";
import { useShellCounts } from "@/components/shell/counts";
import { Card } from "@/components/ui/card";
import { UndoIcon } from "@/components/ui/icons";
import type { TriageCard } from "@/lib/triage/cards";
import {
  decide,
  forget,
  lastDecision,
  move,
  progress,
  restore,
  startDeck,
  type Deck,
  type DeckAction,
} from "@/lib/triage/deck";

import { PaperDetailsView, type DetailsState } from "./paper-details";
import { TriageCardView } from "./triage-card";

// The Triage screen: one waiting paper at a time, decided with a button or a
// key. The screen moves on at once and tells the server afterwards; if the
// server does not take a decision, the paper comes back.

const DECIDED_WORDS: Record<DeckAction, string> = {
  save: "Saved",
  skip: "Skipped",
  later: "Back in a week",
};

const NOT_SAVED: DecisionResult = { ok: false, reason: "failed" };

// What a decision does to the numbers next to the tabs.
function countChange(action: DeckAction, direction: 1 | -1) {
  return {
    waiting: -direction,
    toRead: action === "save" ? direction : 0,
  };
}

function isTyping(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

export function TriageDeck({ cards }: { cards: TriageCard[] }) {
  const router = useRouter();
  const { adjust } = useShellCounts();
  const [deck, setDeck] = useState(() => startDeck(cards.map((card) => card.id)));
  // The handlers read the deck from here, so two quick key presses never act
  // on the same paper twice.
  const deckRef = useRef(deck);
  const [notice, setNotice] = useState<string | null>(null);
  const [details, setDetails] = useState<
    { id: string; state: DetailsState } | null
  >(null);
  const detailsRef = useRef(details);
  const cardsById = useMemo(
    () => new Map(cards.map((card) => [card.id, card])),
    [cards],
  );

  const card = deck.current ? (cardsById.get(deck.current) ?? null) : null;
  const last = lastDecision(deck);
  const { done, total, position } = progress(deck);
  const openDetails =
    details && details.id === deck.current ? details.state : null;

  const change = useCallback((update: (current: Deck) => Deck) => {
    deckRef.current = update(deckRef.current);
    setDeck(deckRef.current);
  }, []);

  const choose = useCallback(
    async (action: DeckAction) => {
      const id = deckRef.current.current;

      if (id === null) {
        return;
      }

      setNotice(null);
      change((current) => decide(current, action));
      adjust(countChange(action, 1));

      const result = await decidePaper(id, action).catch(() => NOT_SAVED);

      if (result.ok) {
        return;
      }

      if (result.reason === "signed_out") {
        router.push("/login?next=/triage");
        return;
      }

      adjust(countChange(action, -1));

      if (result.reason === "not_found") {
        change((current) => forget(current, id));
        setNotice("That paper is no longer in the library.");
        return;
      }

      change((current) => restore(current, id));
      setNotice(
        "That decision did not reach the server, so the paper is back.",
      );
    },
    [adjust, change, router],
  );

  const undo = useCallback(async () => {
    const decision = lastDecision(deckRef.current);

    if (!decision) {
      return;
    }

    setNotice(null);
    change((current) => restore(current, decision.id));
    adjust(countChange(decision.action, -1));

    const result = await decidePaper(decision.id, "clear").catch(
      () => NOT_SAVED,
    );

    if (result.ok) {
      return;
    }

    if (result.reason === "signed_out") {
      router.push("/login?next=/triage");
      return;
    }

    setNotice(
      "Undo did not reach the server. Reload the page to see how things stand.",
    );
  }, [adjust, change, router]);

  const showDetails = useCallback(
    (next: { id: string; state: DetailsState } | null) => {
      detailsRef.current = next;
      setDetails(next);
    },
    [],
  );

  const toggleDetails = useCallback(async () => {
    const id = deckRef.current.current;

    if (id === null) {
      return;
    }

    const open = detailsRef.current;

    // Pressing again closes them, or tries again if they did not load.
    if (open?.id === id && open.state.status !== "failed") {
      showDetails(null);
      return;
    }

    showDetails({ id, state: { status: "loading" } });

    const loaded = await openPaperDetails(id).catch(() => null);
    const now = detailsRef.current;

    // Only if the owner has not closed them or asked for another paper's.
    if (now?.id === id && now.state.status === "loading") {
      showDetails({
        id,
        state: loaded
          ? { status: "ready", details: loaded }
          : { status: "failed" },
      });
    }
  }, [showDetails]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        isTyping(event.target)
      ) {
        return;
      }

      const current = deckRef.current.current;
      const shown = current ? cardsById.get(current) : undefined;

      switch (event.key.toLowerCase()) {
        case "s":
          void choose("save");
          break;
        case "x":
          void choose("skip");
          break;
        case "l":
          void choose("later");
          break;
        case "u":
          void undo();
          break;
        case "j":
          change((deckNow) => move(deckNow, 1));
          break;
        case "k":
          change((deckNow) => move(deckNow, -1));
          break;
        case "o":
          if (shown) {
            window.open(shown.pdfUrl, "_blank", "noopener,noreferrer");
          }
          break;
        case "d":
          void toggleDetails();
          break;
        default:
          return;
      }

      event.preventDefault();
    }

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cardsById, change, choose, toggleDetails, undo]);

  return (
    <div className="mx-auto flex w-full max-w-[470px] flex-col gap-4">
      <div className="flex items-center gap-3 text-[13px]">
        <div
          role="progressbar"
          aria-label="Papers decided in this sitting"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
          className="h-1 flex-1 overflow-hidden rounded-full bg-line"
        >
          <div
            className="h-full rounded-full bg-ink transition-[width]"
            style={{ width: total === 0 ? "0%" : `${(done / total) * 100}%` }}
          />
        </div>
        <span className="text-muted tabular-nums">
          {card ? `${position} of ${total}` : `${done} of ${total}`}
        </span>
        <button
          type="button"
          onClick={() => void undo()}
          disabled={!last}
          title="Undo (U)"
          className="inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 font-medium hover:bg-line disabled:cursor-default disabled:text-muted disabled:hover:bg-transparent"
        >
          <UndoIcon />
          {last ? `Undo: ${DECIDED_WORDS[last.action].toLowerCase()}` : "Undo"}
        </button>
      </div>

      {notice ? (
        <p role="alert" className="text-sm">
          {notice}
        </p>
      ) : null}

      {card ? (
        <TriageCardView
          card={card}
          detailsOpen={openDetails !== null}
          onDecide={(action) => void choose(action)}
          onToggleDetails={() => void toggleDetails()}
        >
          {openDetails ? <PaperDetailsView state={openDetails} /> : null}
        </TriageCardView>
      ) : (
        <Card variant="focus" className="p-6">
          <h1 className="text-[27px] leading-[1.15] font-medium tracking-[-0.015em]">
            Nothing is waiting
          </h1>
          <p className="mt-3 text-base leading-relaxed text-muted">
            {done > 0
              ? `You decided ${done} ${done === 1 ? "paper" : "papers"} in this sitting. `
              : ""}
            New papers show up here once they have been read.
          </p>
        </Card>
      )}
    </div>
  );
}
