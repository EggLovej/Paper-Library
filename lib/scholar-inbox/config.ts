// How the app is allowed to talk to Scholar Inbox. Read from the environment,
// so the off switch does not depend on the database.

export const SCHOLAR_INBOX_SYNC_MODES = ["off", "dry_run", "on"] as const;

// off      nothing is sent or looked up
// dry_run  what would be sent is recorded; no rating is changed
// on       ratings are sent
export type ScholarInboxSyncMode = (typeof SCHOLAR_INBOX_SYNC_MODES)[number];

// Without the variable the app records what it would send. A value it does
// not know switches the sync off: a typing mistake must not send anything.
export function parseScholarInboxSyncMode(
  value: string | undefined,
): ScholarInboxSyncMode {
  const normalized = value?.trim().toLowerCase().replace("-", "_") ?? "";

  if (normalized === "") {
    return "dry_run";
  }

  return (
    SCHOLAR_INBOX_SYNC_MODES.find((mode) => mode === normalized) ?? "off"
  );
}

export function getScholarInboxSyncMode() {
  return parseScholarInboxSyncMode(process.env.SCHOLAR_INBOX_SYNC);
}

// The key that signs the app in: the sha_key of a link in a digest email.
// The whole link may be pasted; the key is taken out of it.
export function parseScholarInboxLoginKey(value: string | undefined) {
  const trimmed = value?.trim() ?? "";

  if (trimmed === "") {
    return null;
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const key = new URL(trimmed).searchParams.get("sha_key")?.trim();

      return key ? key : null;
    } catch {
      return null;
    }
  }

  return trimmed;
}

export function getScholarInboxLoginKey() {
  return parseScholarInboxLoginKey(process.env.SCHOLAR_INBOX_SHA_KEY);
}
