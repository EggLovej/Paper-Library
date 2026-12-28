// Briefs and relevance notes are stored as JSON, and older ones lack fields
// that newer ones have. These read one field without trusting its shape.

export function textOf(value: unknown, key: string) {
  if (value && typeof value === "object" && key in value) {
    const found = (value as Record<string, unknown>)[key];

    return typeof found === "string" && found.trim().length > 0
      ? found.trim()
      : null;
  }

  return null;
}

export function listOf(value: unknown, key: string): unknown[] {
  if (value && typeof value === "object" && key in value) {
    const found = (value as Record<string, unknown>)[key];

    return Array.isArray(found) ? found : [];
  }

  return [];
}
