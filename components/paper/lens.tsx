"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { Segmented } from "@/components/ui/segmented";
import { PLAIN_COOKIE, preferenceCookie } from "@/lib/theme";

// A brief comes in two versions: the technical one and one in plain English.
// The reader picks one for the whole page, and the choice is remembered for
// the next paper.

type Lens = { plain: boolean; setPlain(plain: boolean): void };

const LensContext = createContext<Lens>({ plain: false, setPlain() {} });

export function LensProvider({
  initialPlain,
  children,
}: {
  initialPlain: boolean;
  children: ReactNode;
}) {
  const [plain, setPlainState] = useState(initialPlain);
  const setPlain = useCallback((next: boolean) => {
    setPlainState(next);
    document.cookie = preferenceCookie(PLAIN_COOKIE, next ? "1" : null);
  }, []);
  const lens = useMemo(() => ({ plain, setPlain }), [plain, setPlain]);

  return <LensContext value={lens}>{children}</LensContext>;
}

export function useLens() {
  return useContext(LensContext);
}

const LENSES = [
  { value: "technical", label: "Technical" },
  { value: "plain", label: "Plain English" },
] as const;

export function LensSwitch() {
  const { plain, setPlain } = useLens();

  return (
    <Segmented
      label="Version of the text"
      options={LENSES}
      value={plain ? "plain" : "technical"}
      onChange={(value) => setPlain(value === "plain")}
    />
  );
}
