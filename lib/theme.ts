// Light or dark. "system" follows the device and is what a visitor gets.

export const THEMES = ["system", "light", "dark"] as const;

export type Theme = (typeof THEMES)[number];

// Where the owner's choice is kept. It holds nothing private, and the page
// reads it to arrive in the right colours.
export const THEME_COOKIE = "theme";

// Whether the brief is shown in plain English. Kept the same way, so a
// paper's page arrives in the version the reader chose last.
export const PLAIN_COOKIE = "plain";

export function parseTheme(value: string | undefined): Theme {
  return THEMES.find((theme) => theme === value) ?? "system";
}

const YEAR_SECONDS = 365 * 24 * 60 * 60;

// The text that sets a preference cookie from the page itself.
export function preferenceCookie(name: string, value: string | null) {
  return value === null
    ? `${name}=; Path=/; Max-Age=0; SameSite=Lax`
    : `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${YEAR_SECONDS}; SameSite=Lax`;
}
