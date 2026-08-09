"use client";

import Image from "next/image";
import { useRef } from "react";

import type { PaperCounts, ViewMode } from "./types";

export function SidebarNavigation({
  viewMode,
  onViewModeChange,
  paperCounts,
}: {
  viewMode: ViewMode;
  onViewModeChange: (viewMode: ViewMode) => void;
  paperCounts: PaperCounts;
}) {
  const mainItems: Array<{
    value: ViewMode;
    label: string;
    count: number;
  }> = [
    { value: "inbox", label: "Inbox", count: paperCounts.inbox },
    { value: "all", label: "All Papers", count: paperCounts.all },
    {
      value: "reading_stack",
      label: "Reading Stack",
      count: paperCounts.readingStack,
    },
    { value: "toss_pile", label: "Toss Pile", count: paperCounts.tossPile },
    { value: "projects", label: "Projects", count: paperCounts.projects },
    { value: "authors", label: "Authors", count: paperCounts.authors },
    { value: "models", label: "Models", count: paperCounts.models },
    { value: "activity", label: "Activity", count: paperCounts.activity },
  ];
  const mobileNavigationRef = useRef<HTMLDetailsElement>(null);
  const activeItem =
    mainItems.find((item) => item.value === viewMode) ?? mainItems[0];

  return (
    <>
      <header className="relative z-30 flex min-h-16 items-center justify-between gap-3 rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface)] px-3 py-2 lg:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <Image
            src="/logo.webp"
            alt=""
            width={332}
            height={240}
            preload
            sizes="40px"
            className="h-auto w-10 shrink-0 rounded object-contain"
          />
          <div className="min-w-0">
            <p className="truncate font-serif text-lg font-semibold leading-5 text-[var(--desk-ink)]">
              ArXiv Sieve
            </p>
            <p className="truncate text-xs text-[var(--desk-muted)]">
              {activeItem.label} · {activeItem.count}
            </p>
          </div>
        </div>

        <details ref={mobileNavigationRef} className="group relative shrink-0">
          <summary className="flex min-h-11 list-none items-center gap-2 rounded-md border border-[var(--desk-border)] bg-[var(--desk-surface)] px-3 text-sm font-medium text-[var(--desk-ink)] transition hover:bg-[var(--desk-surface-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--desk-accent)]">
            Views
            <span aria-hidden="true" className="text-xs text-[var(--desk-muted)]">
              ▾
            </span>
          </summary>
          <nav
            aria-label="Paper views"
            className="absolute right-0 top-full mt-2 grid w-64 gap-1 rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface)] p-2 shadow-xl"
          >
            {mainItems.map((item) => (
              <SidebarButton
                key={item.value}
                label={item.label}
                count={item.count}
                isActive={viewMode === item.value}
                onClick={() => {
                  onViewModeChange(item.value);
                  mobileNavigationRef.current?.removeAttribute("open");
                }}
              />
            ))}
          </nav>
        </details>
      </header>

      <aside className="hidden rounded-xl border border-[var(--desk-border)] bg-[var(--desk-surface)] p-4 lg:sticky lg:top-6 lg:block lg:h-[calc(100vh-3rem)] lg:overflow-y-auto">
      <div className="border-b border-[var(--desk-border)] pb-4 text-left">
        <div className="flex items-center gap-3">
          <Image
            src="/logo.webp"
            alt=""
            width={332}
            height={240}
            preload
            sizes="64px"
            className="h-auto w-16 shrink-0 rounded-md object-contain"
          />
          <h1 className="whitespace-nowrap font-serif text-xl font-semibold leading-tight text-[var(--desk-ink)]">
            ArXiv Sieve
          </h1>
        </div>
        <p className="mt-2 text-xs leading-5 text-[var(--desk-muted)]">
          Sort papers before they rot in your inbox.
        </p>
      </div>

      <nav aria-label="Paper views" className="mt-4 grid gap-1">
        {mainItems.map((item) => (
          <SidebarButton
            key={item.value}
            label={item.label}
            count={item.count}
            isActive={viewMode === item.value}
            onClick={() => onViewModeChange(item.value)}
          />
        ))}
      </nav>
      </aside>
    </>
  );
}

function SidebarButton({
  label,
  count,
  isActive,
  onClick,
}: {
  label: string;
  count: number;
  isActive: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={isActive ? "page" : undefined}
      onClick={onClick}
      className={`flex min-h-10 w-full items-center justify-between rounded-md px-3 text-left text-sm font-medium transition ${
        isActive
          ? "bg-[var(--desk-surface-2)] text-[var(--desk-accent)] ring-1 ring-inset ring-[var(--desk-accent)]/25"
          : "text-[var(--desk-ink)] hover:bg-[var(--desk-surface-2)]"
      }`}
    >
      <span className="truncate">{label}</span>
      <span className="ml-2 rounded-full bg-[var(--desk-bg)] px-2 py-0.5 text-xs text-[var(--desk-muted)] ring-1 ring-inset ring-[var(--desk-border)]">
        {count}
      </span>
    </button>
  );
}
