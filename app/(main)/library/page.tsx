import type { Metadata } from "next";
import Link from "next/link";

import { AddPaper } from "@/components/library/add-paper";
import { LibraryFilters } from "@/components/library/library-filters";
import { PaperRow } from "@/components/library/paper-row";
import { isOwnerSignedIn } from "@/lib/auth/session";
import { loadOwnerLibrary, loadPublicLibrary } from "@/lib/library/load";
import {
  countTags,
  filterLibrary,
  hasFilters,
  libraryHref,
  pageOf,
  parseLibraryFilters,
} from "@/lib/library/papers";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Library · ArXiv Sieve",
};

// Adding a paper answers at once; the time is for reading it afterwards.
export const maxDuration = 300;

// The tag filter offers the tags in use most.
const OFFERED_TAGS = 40;

// Every paper, for everyone. A visitor's list is read from the public view;
// the owner's also says where each paper stands.
export default async function LibraryPage({
  searchParams,
}: PageProps<"/library">) {
  const signedIn = await isOwnerSignedIn();
  const supabase = createSupabaseServerClient();

  if (!supabase) {
    throw new Error("The library is not configured.");
  }

  const now = new Date();
  const papers = signedIn
    ? await loadOwnerLibrary(supabase, now)
    : await loadPublicLibrary(supabase, now);
  const filters = parseLibraryFilters(await searchParams, signedIn);
  const found = pageOf(filterLibrary(papers, filters, now), filters.page);
  const filtered = hasFilters(filters);

  return (
    <div className="mx-auto w-full max-w-[720px]">
      <h1 className="sr-only">Library</h1>
      <LibraryFilters
        filters={filters}
        tags={countTags(papers).slice(0, OFFERED_TAGS)}
        owner={signedIn}
      />

      <div className="mt-5 flex min-h-9 items-center justify-between gap-3">
        <p className="text-sm text-muted" aria-live="polite">
          {filtered
            ? `${found.total} of ${papers.length} papers`
            : `${papers.length} ${papers.length === 1 ? "paper" : "papers"}`}
        </p>
        {signedIn ? <AddPaper /> : null}
      </div>

      {found.items.length > 0 ? (
        <ul className="mt-3 flex flex-col gap-2">
          {found.items.map((paper) => (
            <PaperRow key={paper.id} paper={paper} />
          ))}
        </ul>
      ) : (
        <p className="mt-10 text-center text-[15px] text-muted">
          {filtered
            ? "No paper matches. Try fewer words or clear the filters."
            : "The library is empty."}
        </p>
      )}

      {found.pages > 1 ? (
        <nav
          aria-label="Pages"
          className="mt-6 flex items-center justify-between gap-3 text-sm"
        >
          {found.page > 1 ? (
            <Link
              href={libraryHref(filters, { page: found.page - 1 })}
              className="underline-offset-4 hover:underline"
            >
              Newer
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted">
            Page {found.page} of {found.pages}
          </span>
          {found.page < found.pages ? (
            <Link
              href={libraryHref(filters, { page: found.page + 1 })}
              className="underline-offset-4 hover:underline"
            >
              Older
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </div>
  );
}
