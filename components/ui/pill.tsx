import type { ReactNode } from "react";

// A small label. "mark" is the highlighter and always carries dark text.

type PillTone = "mark" | "outline" | "grey";

const TONES: Record<PillTone, string> = {
  mark: "bg-mark text-mark-ink",
  outline: "border border-ink text-ink",
  grey: "bg-line text-ink",
};

export function Pill({
  tone,
  children,
}: {
  tone: PillTone;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-xs font-medium whitespace-nowrap ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}
