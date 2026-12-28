"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { useShellCounts } from "./counts";

// The three destinations. On a phone they sit at the bottom of the screen,
// where a thumb reaches them; from tablet width up they sit in the top bar.
// A visitor has the library only.

const TAB =
  "inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-sm font-medium";

function Tab({
  href,
  active,
  count,
  children,
}: {
  href: string;
  active: boolean;
  count?: number;
  children: string;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`${TAB} ${active ? "bg-ink text-surface" : "text-ink hover:bg-line"}`}
    >
      {children}
      {count === undefined ? null : (
        <span className={`tabular-nums ${active ? "opacity-70" : "text-muted"}`}>
          {count}
        </span>
      )}
    </Link>
  );
}

export function ShellTabs({ signedIn }: { signedIn: boolean }) {
  const pathname = usePathname();
  const { counts } = useShellCounts();

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-10 flex justify-center gap-1 border-t border-line bg-page px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:static sm:border-0 sm:p-0"
    >
      {signedIn ? (
        <>
          <Tab
            href="/triage"
            active={pathname.startsWith("/triage")}
            count={counts?.waiting}
          >
            Triage
          </Tab>
          <Tab
            href="/reading"
            active={pathname.startsWith("/reading")}
            count={counts?.toRead}
          >
            Reading
          </Tab>
        </>
      ) : null}
      {/* A paper's page belongs to the library. */}
      <Tab
        href="/library"
        active={
          pathname.startsWith("/library") || pathname.startsWith("/paper/")
        }
      >
        Library
      </Tab>
    </nav>
  );
}
