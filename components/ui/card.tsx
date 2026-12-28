import type { ReactNode } from "react";

// A flat white surface. "focus" is the one card a screen is about, with an
// ink border; "plain" is for everything else.

type CardVariant = "focus" | "plain";

const VARIANTS: Record<CardVariant, string> = {
  focus: "rounded-[18px] border border-ink",
  plain: "rounded-[14px] border border-line",
};

export function Card({
  variant = "plain",
  className = "",
  children,
}: {
  variant?: CardVariant;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`bg-surface ${VARIANTS[variant]} ${className}`}>
      {children}
    </div>
  );
}
