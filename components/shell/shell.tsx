import Link from "next/link";
import type { ReactNode } from "react";

import { SettingsIcon } from "@/components/ui/icons";
import type { ShellCounts } from "@/lib/triage/load";

import { ShellCountsProvider } from "./counts";
import { ShellTabs } from "./shell-tabs";

// The frame around every screen of the second interface: the name on the
// left, the tabs in the middle, settings on the right, and one centred column
// below. A visitor sees the library tab and a way to sign in.
export function Shell({
  signedIn,
  counts,
  children,
}: {
  signedIn: boolean;
  counts: ShellCounts | null;
  children: ReactNode;
}) {
  return (
    <ShellCountsProvider initial={counts}>
      <div className="ui-shell flex flex-1 flex-col bg-page font-ui text-ink">
        <header className="flex items-center justify-between px-5 py-4 sm:grid sm:grid-cols-[1fr_auto_1fr]">
          <Link
            href={signedIn ? "/triage" : "/"}
            className="justify-self-start text-[15px] font-medium"
          >
            ArXiv Sieve
          </Link>
          <ShellTabs signedIn={signedIn} />
          {signedIn ? (
            <Link
              href="/profile"
              aria-label="Settings"
              title="Settings"
              className="inline-flex size-9 items-center justify-center justify-self-end rounded-full hover:bg-line"
            >
              <SettingsIcon />
            </Link>
          ) : (
            <Link
              href="/login"
              className="justify-self-end text-sm text-muted underline-offset-4 hover:text-ink hover:underline"
            >
              Sign in
            </Link>
          )}
        </header>
        <main className="flex-1 px-4 pt-2 pb-28 sm:px-6 sm:pt-8 sm:pb-16">
          {children}
        </main>
      </div>
    </ShellCountsProvider>
  );
}
