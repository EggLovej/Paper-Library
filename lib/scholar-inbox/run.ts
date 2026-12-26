import { getErrorMessage } from "../errors";
import { redactSensitiveText } from "../redact";
import type { SupabaseServerClient } from "../supabase/server";
import { getTelegramTarget } from "../telegram/notify";
import { escapeHtml } from "../telegram/render";
import { createScholarInboxSessionClient } from "./client";
import {
  getScholarInboxLoginKey,
  getScholarInboxSyncMode,
  scholarInboxSyncRunsHere,
} from "./config";
import { createSyncStore } from "./store";
import { syncScholarInboxRatings, type SyncOutcome } from "./sync";

// One run of the sync with the real database, Scholar Inbox and Telegram.
// Called by the worker after its jobs, so it reports a failure instead of
// throwing it. A copy of the app that is not the live site leaves the queue
// untouched.
export async function runScholarInboxSync(
  supabase: SupabaseServerClient,
  { deadlineMs }: { deadlineMs: number },
): Promise<SyncOutcome | null> {
  if (!scholarInboxSyncRunsHere()) {
    return null;
  }

  const loginKey = getScholarInboxLoginKey();
  const secrets = loginKey ? [loginKey] : [];

  try {
    return await syncScholarInboxRatings({
      mode: getScholarInboxSyncMode(),
      store: createSyncStore(supabase),
      client: loginKey ? createScholarInboxSessionClient(loginKey) : null,
      secrets,
      deadlineMs,
      notifyOwner: async (text) => {
        const target = await getTelegramTarget(supabase);

        if (target) {
          await target.telegram.sendMessage(target.chatId, {
            text: escapeHtml(text),
          });
        }
      },
    });
  } catch (error) {
    console.error("The Scholar Inbox sync failed", {
      error: redactSensitiveText(
        getErrorMessage(error, "Unknown error."),
        secrets,
      ),
    });

    return null;
  }
}
