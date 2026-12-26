import type { ButtonHTMLAttributes } from "react";

// A pill-shaped button, 44px high so it is easy to hit on a phone. "filled"
// is the one main action of a screen; everything else is outlined.

type ButtonVariant = "filled" | "outline";

const BASE =
  "inline-flex h-11 items-center justify-center gap-2 rounded-full px-5 text-[15px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50";

const VARIANTS: Record<ButtonVariant, string> = {
  filled: "bg-ink text-surface hover:opacity-85",
  outline: "border border-ink bg-surface text-ink hover:bg-page",
};

export function Button({
  variant = "outline",
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button
      type={type}
      className={`${BASE} ${VARIANTS[variant]} ${className}`}
      {...props}
    />
  );
}
