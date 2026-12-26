import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";

import { ProfileEditor } from "@/components/profile/profile-editor";
import { ScholarInboxSync } from "@/components/profile/scholar-inbox-sync";
import { TelegramConnection } from "@/components/profile/telegram-connection";
import {
  MAX_PROFILE_LENGTH,
  loadInterestProfile,
} from "@/lib/analysis/profile";
import { ADMIN_COOKIE_NAME, verifyAdminSessionToken } from "@/lib/auth/admin";
import { getErrorMessage } from "@/lib/errors";
import {
  getScholarInboxLoginKey,
  getScholarInboxSyncMode,
  scholarInboxSyncRunsHere,
} from "@/lib/scholar-inbox/config";
import { loadSyncOverview } from "@/lib/scholar-inbox/store";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isTelegramConfigured } from "@/lib/telegram/client";
import { loadTelegramConnection } from "@/lib/telegram/connection";

export const metadata: Metadata = {
  title: "Interest profile · ArXiv Sieve",
};

// The profile is private, so the page is rendered for the signed-in owner
// only and says nothing about its content to anyone else.
export default async function ProfilePage() {
  const cookieStore = await cookies();
  const isAdmin = verifyAdminSessionToken(
    cookieStore.get(ADMIN_COOKIE_NAME)?.value,
  );
  const supabase = isAdmin ? createSupabaseServerClient() : null;
  const profile = supabase ? await loadInterestProfile(supabase) : null;
  const telegram = supabase ? await loadTelegramConnection(supabase) : null;
  // The rest of the page does not depend on this section.
  const scholarInbox = supabase
    ? await loadSyncOverview(supabase).catch((error: unknown) => {
        console.error("The Scholar Inbox sync could not be loaded", {
          error: getErrorMessage(error, "Unknown error."),
        });

        return null;
      })
    : null;

  return (
    <main className="mx-auto w-full max-w-2xl px-5 py-10">
      <Link
        href="/"
        className="text-sm font-medium text-[var(--desk-accent)] underline-offset-2 hover:underline"
      >
        Back to the library
      </Link>
      <h1 className="mt-4 font-serif text-3xl font-semibold text-[var(--desk-ink)]">
        Interest profile
      </h1>

      {isAdmin ? (
        <>
          <p className="mt-3 text-base leading-7 text-[var(--desk-muted)]">
            Every paper is judged against this text. Write it the way you
            would explain your taste to a colleague. Only you can see it.
          </p>
          <ProfileEditor
            initialStatement={profile?.statement ?? ""}
            maxLength={MAX_PROFILE_LENGTH}
          />
          <TelegramConnection
            initialStatus={{
              configured: isTelegramConfigured(),
              connected: telegram?.chatId != null,
              botUsername: telegram?.botUsername ?? null,
            }}
          />
          {scholarInbox ? (
            <ScholarInboxSync
              initialOverview={{
                mode: getScholarInboxSyncMode(),
                loginKeySet: getScholarInboxLoginKey() !== null,
                runsHere: scholarInboxSyncRunsHere(),
                ...scholarInbox,
              }}
            />
          ) : null}
        </>
      ) : (
        <p className="mt-3 text-base leading-7 text-[var(--desk-muted)]">
          Unlock curator mode in the library first, then open this page again.
        </p>
      )}
    </main>
  );
}
