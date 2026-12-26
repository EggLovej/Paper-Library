// Where to go after signing in. The address comes from the query string, so
// only a path inside this site is accepted.
export function safeNextPath(value: unknown, fallback = "/triage") {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    /[\u0000-\u001f]/.test(value)
  ) {
    return fallback;
  }

  return value;
}
