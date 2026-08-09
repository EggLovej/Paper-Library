type Metadata = unknown;

function getMetadataValue(metadata: Metadata, key: string) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return undefined;
  }

  return (metadata as Record<string, unknown>)[key];
}

export function getMetadataString(metadata: Metadata, key: string) {
  const value = getMetadataValue(metadata, key);

  return typeof value === "string" ? value : null;
}

export function getMetadataNumber(metadata: Metadata, key: string) {
  const value = getMetadataValue(metadata, key);

  return typeof value === "number" ? value : null;
}

export function getMetadataBoolean(metadata: Metadata, key: string) {
  const value = getMetadataValue(metadata, key);

  return typeof value === "boolean" ? value : null;
}
