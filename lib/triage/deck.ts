// The Triage screen's queue: which papers still wait, which one is shown, and
// what was decided in this sitting, so the last decision can be taken back.
// Nothing here talks to the server; the screen sends each decision itself.

export type DeckAction = "save" | "skip" | "later";

export type DeckDecision = {
  id: string;
  action: DeckAction;
  // Where the paper stood in the queue, so undo puts it back there.
  position: number;
};

export type Deck = {
  // The papers that still wait, best first.
  waiting: string[];
  // The paper on screen, or null when none waits.
  current: string | null;
  // This sitting's decisions, oldest first.
  decided: DeckDecision[];
};

export function startDeck(ids: string[]): Deck {
  return { waiting: ids, current: ids[0] ?? null, decided: [] };
}

// Decides the paper on screen and shows the one that follows it.
export function decide(deck: Deck, action: DeckAction): Deck {
  if (deck.current === null) {
    return deck;
  }

  const position = deck.waiting.indexOf(deck.current);

  if (position === -1) {
    return deck;
  }

  const waiting = deck.waiting.filter((id) => id !== deck.current);

  return {
    waiting,
    current: waiting[position] ?? waiting[waiting.length - 1] ?? null,
    decided: [...deck.decided, { id: deck.current, action, position }],
  };
}

// Puts a decided paper back where it stood and shows it. Used by undo, and
// when the server did not take a decision.
export function restore(deck: Deck, id: string): Deck {
  const decision = deck.decided.find((entry) => entry.id === id);

  if (!decision) {
    return deck;
  }

  const waiting = [...deck.waiting];

  waiting.splice(Math.min(decision.position, waiting.length), 0, id);

  return {
    waiting,
    current: id,
    decided: deck.decided.filter((entry) => entry.id !== id),
  };
}

// Drops a decided paper for good, for one that turned out to be gone from
// the library.
export function forget(deck: Deck, id: string): Deck {
  return { ...deck, decided: deck.decided.filter((entry) => entry.id !== id) };
}

export function lastDecision(deck: Deck) {
  return deck.decided[deck.decided.length - 1] ?? null;
}

// Shows the next or the previous waiting paper without deciding anything.
export function move(deck: Deck, step: 1 | -1): Deck {
  if (deck.current === null) {
    return deck;
  }

  const position = deck.waiting.indexOf(deck.current) + step;

  if (position < 0 || position >= deck.waiting.length) {
    return deck;
  }

  return { ...deck, current: deck.waiting[position] };
}

// "3 of 12": the paper on screen counts as the next one to decide.
export function progress(deck: Deck) {
  const done = deck.decided.length;
  const total = done + deck.waiting.length;

  return { done, total, position: Math.min(done + 1, total) };
}
