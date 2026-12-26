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

// Whether this copy of the app works through the queue of ratings.
//
// Verdicts are noted in the database wherever they are given. Sending them is
// the live site's job alone: a preview deployment, or the app on someone's
// machine, can be connected to the live site's database with other settings
// (no login key, a dry run). If it took ratings from the queue it would
// settle them its own way, and the live site would never send them.
//
// So on Vercel only the production deployment runs the sync. Anywhere else
// it runs only where SCHOLAR_INBOX_SYNC is set on purpose.
export function scholarInboxSyncRunsHere(
  env: Record<string, string | undefined> = process.env,
) {
  const vercelEnvironment = env.VERCEL_ENV?.trim() ?? "";

  if (vercelEnvironment !== "") {
    return vercelEnvironment === "production";
  }

  return (env.SCHOLAR_INBOX_SYNC?.trim() ?? "") !== "";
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
