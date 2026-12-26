"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { useShellCounts } from "./counts";

// The three destinations. On a phone they sit at the bottom of the screen,
// where a thumb reaches them; from tablet width up they sit in the top bar.

const TAB = "inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-sm font-medium";

function Count({ value, active }: { value: number | undefined; active: boolean }) {
  if (value === undefined) {
    return null;
  }

  return (
    <span className={`tabular-nums ${active ? "opacity-70" : "text-muted"}`}>
      {value}
    </span>
  );
}

export function ShellTabs({ signedIn }: { signedIn: boolean }) {
  const pathname = usePathname();
  const { counts } = useShellCounts();
  const onTriage = pathname.startsWith("/triage");

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-10 flex justify-center gap-1 border-t border-line bg-page px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:static sm:border-0 sm:p-0"
    >
      {signedIn ? (
        <>
          <Link
            href="/triage"
            aria-current={onTriage ? "page" : undefined}
            className={`${TAB} ${onTriage ? "bg-ink text-surface" : "text-ink hover:bg-line"}`}
          >
            Triage
            <Count value={counts?.waiting} active={onTriage} />
          </Link>
          {/* The reading list is the next screen to be built. */}
          <span
            aria-disabled="true"
            title="The reading list is not built yet"
            className={`${TAB} cursor-default text-muted`}
          >
            Reading
            <Count value={counts?.saved} active={false} />
          </span>
        </>
      ) : null}
      {/* Until the new library exists, this leads to the first interface. */}
      <Link href="/" className={`${TAB} text-ink hover:bg-line`}>
        Library
      </Link>
    </nav>
  );
}
