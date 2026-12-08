const KNOWN_MODEL_NAMES: Record<string, string> = {
  "claude-opus-5-5": "Claude Opus 5.5",
  "gemini-3.8-flash": "Gemini 3.8 Flash",
  // Retired models, still named by the analyses they wrote.
  "gemini-2.5-flash": "Gemini 2.5 Flash",
  "gemini-2.5-pro": "Gemini 2.5 Pro",
  "gemini-1.5-flash": "Gemini 1.5 Flash",
  "gemini-1.5-pro": "Gemini 1.5 Pro",
};

export function formatModelName(value?: string | null) {
  if (!value) {
    return "Model unknown";
  }

  return (
    KNOWN_MODEL_NAMES[value] ??
    value
      .split("-")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ")
  );
}
