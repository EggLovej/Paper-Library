"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import type { ShellCounts } from "@/lib/triage/load";

// The numbers next to the tabs. The server counts whenever it draws the
// frame; in between, a screen moves them itself as the owner decides, so
// they keep up without asking the server again.

type CountsContextValue = {
  // Null for a visitor, who is shown no counts.
  counts: ShellCounts | null;
  adjust(change: Partial<ShellCounts>): void;
};

const CountsContext = createContext<CountsContextValue>({
  counts: null,
  adjust() {},
});

type Moves = { since: ShellCounts | null; waiting: number; toRead: number };

export function ShellCountsProvider({
  fromServer,
  children,
}: {
  fromServer: ShellCounts | null;
  children: ReactNode;
}) {
  // What the screens moved since the server last counted. A new count from
  // the server already includes those moves, so they start again at zero.
  const [moves, setMoves] = useState<Moves>({
    since: fromServer,
    waiting: 0,
    toRead: 0,
  });
  const current =
    moves.since === fromServer
      ? moves
      : { since: fromServer, waiting: 0, toRead: 0 };
  const adjust = useCallback(
    (change: Partial<ShellCounts>) => {
      setMoves((previous) => {
        const base =
          previous.since === fromServer
            ? previous
            : { since: fromServer, waiting: 0, toRead: 0 };

        return {
          since: fromServer,
          waiting: base.waiting + (change.waiting ?? 0),
          toRead: base.toRead + (change.toRead ?? 0),
        };
      });
    },
    [fromServer],
  );
  const value = useMemo(
    () => ({
      counts: fromServer && {
        waiting: Math.max(0, fromServer.waiting + current.waiting),
        toRead: Math.max(0, fromServer.toRead + current.toRead),
      },
      adjust,
    }),
    [fromServer, current.waiting, current.toRead, adjust],
  );

  return <CountsContext value={value}>{children}</CountsContext>;
}

export function useShellCounts() {
  return useContext(CountsContext);
}
