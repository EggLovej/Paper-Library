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

// The numbers next to the tabs. The server counts once when the page loads;
// after that a screen moves them itself as the owner decides, so they keep up
// without asking the server again.

type CountsContextValue = {
  // Null for a visitor, who is shown no counts.
  counts: ShellCounts | null;
  adjust(change: Partial<ShellCounts>): void;
};

const CountsContext = createContext<CountsContextValue>({
  counts: null,
  adjust() {},
});

export function ShellCountsProvider({
  initial,
  children,
}: {
  initial: ShellCounts | null;
  children: ReactNode;
}) {
  const [counts, setCounts] = useState(initial);
  const adjust = useCallback((change: Partial<ShellCounts>) => {
    setCounts(
      (current) =>
        current && {
          waiting: Math.max(0, current.waiting + (change.waiting ?? 0)),
          saved: Math.max(0, current.saved + (change.saved ?? 0)),
        },
    );
  }, []);
  const value = useMemo(() => ({ counts, adjust }), [counts, adjust]);

  return <CountsContext value={value}>{children}</CountsContext>;
}

export function useShellCounts() {
  return useContext(CountsContext);
}
