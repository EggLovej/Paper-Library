import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { HealthPanel } from "@/components/settings/health-panel";
import { ProfileEditor } from "@/components/settings/profile-editor";
import { ScholarInboxSync } from "@/components/settings/scholar-inbox-sync";
import { TelegramConnection } from "@/components/settings/telegram-connection";
import { ThemeSwitch } from "@/components/settings/theme-switch";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  MAX_PROFILE_LENGTH,
  loadInterestProfile,
} from "@/lib/analysis/profile";
import { isOwnerSignedIn } from "@/lib/auth/session";
import { getErrorMessage } from "@/lib/errors";
import { loadHealth } from "@/lib/health/load";
import {
  getScholarInboxLoginKey,
  getScholarInboxSyncMode,
  scholarInboxSyncRunsHere,
} from "@/lib/scholar-inbox/config";
import { loadSyncOverview } from "@/lib/scholar-inbox/store";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isTelegramConfigured } from "@/lib/telegram/client";
import { loadTelegramConnection } from "@/lib/telegram/connection";
import { THEME_COOKIE, parseTheme } from "@/lib/theme";

import { signOut } from "./actions";

export const metadata: Metadata = {
  title: "Settings · ArXiv Sieve",
};

// A section that cannot be loaded is left out and noted in the log; the
// others are still shown.
function orNothing<Value>(section: string, loading: Promise<Value>) {
  return loading.catch((error: unknown) => {
    console.error(`Settings: ${section} could not be loaded`, {
      error: getErrorMessage(error, "Unknown error."),
    });

    return null;
  });
}

// The owner's settings: what papers are judged against, where they are
// announced and rated, how the app looks, and whether everything runs.
export default async function SettingsPage() {
  if (!(await isOwnerSignedIn())) {
    redirect("/login?next=/settings");
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    throw new Error("The library is not configured.");
  }

  const now = new Date();
  const [profile, telegram, scholarInbox, health] = await Promise.all([
    loadInterestProfile(supabase),
    loadTelegramConnection(supabase),
    orNothing("the Scholar Inbox sync", loadSyncOverview(supabase)),
    orNothing("the health panel", loadHealth(supabase, now)),
  ]);
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);

  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4">
      <h1 className="text-2xl font-medium tracking-tight">Settings</h1>

      <Card className="p-5 sm:p-6">
        <section>
          <h2 className="text-lg font-medium">Interest profile</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-muted">
            Every paper is judged against this text. Write it the way you
            would explain your taste to a colleague. Only you can see it.
          </p>
          <ProfileEditor
            initialStatement={profile?.statement ?? ""}
            maxLength={MAX_PROFILE_LENGTH}
          />
        </section>
      </Card>

      <Card className="p-5 sm:p-6">
        <TelegramConnection
          initialStatus={{
            configured: isTelegramConfigured(),
            connected: telegram?.chatId != null,
            botUsername: telegram?.botUsername ?? null,
          }}
        />
      </Card>

      {scholarInbox ? (
        <Card className="p-5 sm:p-6">
          <ScholarInboxSync
            initialOverview={{
              mode: getScholarInboxSyncMode(),
              loginKeySet: getScholarInboxLoginKey() !== null,
              runsHere: scholarInboxSyncRunsHere(),
              ...scholarInbox,
            }}
          />
        </Card>
      ) : null}

      <Card className="p-5 sm:p-6">
        <section>
          <h2 className="text-lg font-medium">Browser extension</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-muted">
            The extension adds the paper on the page you are looking at. It
            signs in with a key of its own, the variable{" "}
            <code>EXTENSION_API_SECRET</code> in Vercel.{" "}
            {process.env.EXTENSION_API_SECRET
              ? "The key is set."
              : "The key is not set, so the extension cannot add papers."}
          </p>
        </section>
      </Card>

      <Card className="p-5 sm:p-6">
        <section>
          <h2 className="text-lg font-medium">Appearance</h2>
          <p className="mt-2 mb-3 text-[15px] leading-relaxed text-muted">
            Light or dark. The choice is kept on this device.
          </p>
          <ThemeSwitch initial={theme} />
        </section>
      </Card>

      {health ? (
        <Card className="p-5 sm:p-6">
          <HealthPanel health={health} now={now} />
        </Card>
      ) : null}

      <form action={signOut} className="mt-2">
        <Button type="submit">Sign out</Button>
      </form>
    </div>
  );
}
