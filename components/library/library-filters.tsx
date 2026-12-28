"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { FIELD } from "@/components/ui/field";
import { STATUS_NAMES } from "@/components/ui/status-pill";
import {
  ADDED_OPTIONS,
  OWNER_STATUSES,
  hasFilters,
  libraryHref,
  type LibraryFilters as Filters,
} from "@/lib/library/papers";

// The search field and the filters of the library. Every change becomes a
// new page address, so a search survives a reload, can be sent to someone
// and is undone with Back. Without JavaScript the form still works as a
// plain search form.

// Two to a row on a phone, side by side from there on.
const SELECT =
  "h-9 w-full min-w-0 rounded-full border bg-surface pr-2 pl-3 text-sm text-ink sm:w-auto sm:max-w-[15rem]";

function FilterSelect({
  name,
  label,
  value,
  options,
  onChange,
}: {
  name: string;
  label: string;
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <select
      name={name}
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      // A filter that is in use stands out from the ones that are not.
      className={`${SELECT} ${value === options[0].value ? "border-line" : "border-ink"}`}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

export function LibraryFilters({
  filters,
  tags,
  owner,
}: {
  filters: Filters;
  tags: Array<{ tag: string; count: number }>;
  owner: boolean;
}) {
  const router = useRouter();
  // What is in the search field. It follows the address whenever that
  // changes, for example on Back.
  const [typed, setTyped] = useState({ at: filters.q, text: filters.q });
  const text = typed.at === filters.q ? typed.text : filters.q;

  function show(change: Partial<Filters>) {
    router.push(libraryHref(filters, change));
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    show({ q: text.trim() });
  }

  // A tag from the address that is not among the common ones is still shown
  // as chosen.
  const tagOptions = [
    { value: "", label: "Any tag" },
    ...(filters.tag &&
    !tags.some((entry) => entry.tag.toLowerCase() === filters.tag?.toLowerCase())
      ? [{ value: filters.tag, label: filters.tag }]
      : []),
    ...tags.map((entry) => ({
      value: entry.tag,
      label: `${entry.tag} (${entry.count})`,
    })),
  ];
  const chosenTag =
    tagOptions.find(
      (option) => option.value.toLowerCase() === filters.tag?.toLowerCase(),
    )?.value ?? "";

  return (
    <form action="/library" method="get" role="search" onSubmit={search}>
      <input
        type="search"
        name="q"
        value={text}
        onChange={(event) =>
          setTyped({ at: filters.q, text: event.target.value })
        }
        enterKeyHint="search"
        aria-label="Search the library"
        placeholder="Search titles, authors, tags and summaries"
        className={FIELD}
      />
      <div className="mt-3 grid grid-cols-2 items-center gap-2 sm:flex sm:flex-wrap">
        <FilterSelect
          name="tag"
          label="Tag"
          value={chosenTag}
          options={tagOptions}
          onChange={(tag) => show({ tag: tag || null })}
        />
        <FilterSelect
          name="added"
          label="Added"
          value={filters.added}
          options={ADDED_OPTIONS.map((option) => ({
            value: option.value,
            label: option.value === "any" ? "Added any time" : option.label,
          }))}
          onChange={(added) =>
            show({
              added:
                ADDED_OPTIONS.find((option) => option.value === added)?.value ??
                "any",
            })
          }
        />
        {owner ? (
          <>
            <FilterSelect
              name="status"
              label="Status"
              value={filters.status}
              options={[
                { value: "any", label: "Any status" },
                ...OWNER_STATUSES.map((status) => ({
                  value: status,
                  label: STATUS_NAMES[status],
                })),
              ]}
              onChange={(status) =>
                show({
                  status:
                    OWNER_STATUSES.find((value) => value === status) ?? "any",
                })
              }
            />
            <FilterSelect
              name="source"
              label="Source"
              value={filters.source}
              options={[
                { value: "any", label: "Any source" },
                { value: "scholar_inbox", label: "Scholar Inbox" },
                { value: "manual", label: "Added by hand" },
              ]}
              onChange={(source) =>
                show({
                  source:
                    source === "scholar_inbox" || source === "manual"
                      ? source
                      : "any",
                })
              }
            />
          </>
        ) : null}
        {filters.author ? (
          <>
            <input type="hidden" name="author" value={filters.author} />
            <Link
              href={libraryHref(filters, { author: null })}
              aria-label={`Stop filtering by ${filters.author}`}
              className="inline-flex h-9 min-w-0 items-center justify-between gap-2 rounded-full border border-ink bg-surface px-3 text-sm sm:max-w-[15rem]"
            >
              <span className="truncate">{filters.author}</span>
              <span aria-hidden="true">×</span>
            </Link>
          </>
        ) : null}
        {hasFilters(filters) ? (
          <Link
            href="/library"
            className="px-1 text-sm text-muted underline-offset-4 hover:text-ink hover:underline"
          >
            Clear
          </Link>
        ) : null}
      </div>
    </form>
  );
}
