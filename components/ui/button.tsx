import type { ButtonHTMLAttributes } from "react";

// A pill-shaped button. "filled" is the one main action of a screen;
// everything else is outlined. The regular size is 44px high, so it is easy
// to hit on a phone; "small" is for actions inside a row.

type ButtonVariant = "filled" | "outline";
type ButtonSize = "regular" | "small";

const BASE =
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50";

const SIZES: Record<ButtonSize, string> = {
  regular: "h-11 px-5 text-[15px]",
  small: "h-9 px-4 text-sm",
};

const VARIANTS: Record<ButtonVariant, string> = {
  filled: "bg-ink text-surface hover:opacity-85",
  outline: "border border-ink bg-surface text-ink hover:bg-page",
};

// The same look for a link that acts as a button.
export function buttonClasses({
  variant = "outline",
  size = "regular",
}: { variant?: ButtonVariant; size?: ButtonSize } = {}) {
  return `${BASE} ${SIZES[size]} ${VARIANTS[variant]}`;
}

export function Button({
  variant = "outline",
  size = "regular",
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  return (
    <button
      type={type}
      className={`${buttonClasses({ variant, size })} ${className}`}
      {...props}
    />
  );
}
