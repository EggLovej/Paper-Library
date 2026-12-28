import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";

import { LensProvider } from "@/components/paper/lens";
import { OwnerPanel } from "@/components/paper/owner-panel";
import { PaperBrief } from "@/components/paper/paper-brief";
import { PaperTools } from "@/components/paper/paper-tools";
import { ReadingWatch } from "@/components/paper/reading-watch";
import { buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { isOwnerSignedIn } from "@/lib/auth/session";
import { NO_FILTERS, formatDay, libraryHref } from "@/lib/library/papers";
import { formatModelName } from "@/lib/model-names";
import { isArxivId } from "@/lib/arxiv";
import { loadPaperPage } from "@/lib/paper/load";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { PLAIN_COOKIE } from "@/lib/theme";

// Analysing a paper again answers at once; the time is for the reading.
export const maxDuration = 300;

// A paper with a long author list names the first ones.
const SHOWN_AUTHORS = 12;

// The page and its title ask for the same paper; it is loaded once.
const getPaper = cache(async (arxivId: string) => {
  // An address that cannot be a paper is not looked up.
  if (!isArxivId(arxivId)) {
    return null;
  }

  const signedIn = await isOwnerSignedIn();
  const supabase = createSupabaseServerClient();

  if (!supabase) {
    throw new Error("The library is not configured.");
  }

  return loadPaperPage(supabase, arxivId, { owner: signedIn });
});

export async function generateMetadata({
  params,
}: PageProps<"/paper/[arxivId]">): Promise<Metadata> {
  const { arxivId } = await params;
  const paper = await getPaper(arxivId).catch(() => null);

  return {
    title: paper ? `${paper.title} · ArXiv Sieve` : "ArXiv Sieve",
  };
}

// One paper: its brief for everyone and, for the owner, why it was judged
// the way it was and what to do with it.
export default async function PaperPage({
  params,
}: PageProps<"/paper/[arxivId]">) {
  const { arxivId } = await params;
  const paper = await getPaper(arxivId);

  if (!paper) {
    notFound();
  }

  const plain = (await cookies()).get(PLAIN_COOKIE)?.value === "1";
  const { owner } = paper;
  const added = formatDay(paper.addedAt);
  const authors = paper.authors.slice(0, SHOWN_AUTHORS);
  const moreAuthors = paper.authors.length - authors.length;
  const isAnalyzedAgain =
    paper.state === "in_progress" && paper.analyses.length > 0;

  return (
    <LensProvider initialPlain={plain}>
      <article className="mx-auto w-full max-w-[720px]">
        <header>
          <p className="text-sm text-muted">
            arXiv {paper.arxivId}
            {added ? ` · Added ${added}` : ""}
          </p>
          <h1 className="mt-2 text-[27px] leading-[1.15] font-medium tracking-[-0.015em] text-balance sm:text-[32px]">
            {paper.title}
          </h1>
          {authors.length > 0 ? (
            <p className="mt-3 text-[15px] leading-relaxed text-muted">
              {authors.map((author, index) => (
                <span key={`${author}-${index}`}>
                  {index > 0 ? ", " : ""}
                  <Link
                    href={libraryHref(NO_FILTERS, { author })}
                    className="underline-offset-4 hover:text-ink hover:underline"
                  >
                    {author}
                  </Link>
                </span>
              ))}
              {moreAuthors > 0 ? ` and ${moreAuthors} more` : ""}
            </p>
          ) : null}
          {paper.tags.length > 0 ? (
            <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Tags">
              {paper.tags.map((tag) => (
                <li key={tag}>
                  <Link
                    href={libraryHref(NO_FILTERS, { tag })}
                    className="inline-flex h-6 items-center rounded-full bg-line px-2.5 text-xs font-medium hover:bg-ink hover:text-surface"
                  >
                    {tag}
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="mt-5 flex flex-wrap gap-2">
            <a
              href={paper.pdfUrl}
              target="_blank"
              rel="noreferrer"
              className={buttonClasses({
                size: "small",
                variant: owner ? "outline" : "filled",
              })}
            >
              Open PDF
            </a>
            <a
              href={paper.abstractUrl}
              target="_blank"
              rel="noreferrer"
              className={buttonClasses({ size: "small" })}
            >
              arXiv page
            </a>
          </div>
        </header>

        {owner ? (
          <div className="mt-6">
            <OwnerPanel paperId={paper.id} arxivId={paper.arxivId} owner={owner} />
          </div>
        ) : null}

        {paper.state === "in_progress" ? <ReadingWatch /> : null}

        {paper.analyses.length === 0 ? (
          <Card className="mt-6 p-5 text-[15px] leading-relaxed text-muted sm:p-7">
            {paper.state === "in_progress"
              ? "This paper is being read. Its brief appears here in a few minutes."
              : "This paper could not be read, so it has no brief."}
          </Card>
        ) : null}

        {isAnalyzedAgain && owner ? (
          <p role="status" className="mt-6 text-sm text-muted">
            {owner.job?.kind === "analyze" && owner.job.model
              ? `${formatModelName(owner.job.model)} is analysing this paper again.`
              : "This paper is being analysed again."}{" "}
            The new brief appears here when it is done.
          </p>
        ) : null}

        {paper.analyses.length > 0 ? (
          <div className={isAnalyzedAgain && owner ? "mt-3" : "mt-6"}>
            <PaperBrief
              analyses={paper.analyses}
              saving={
                owner
                  ? {
                      paperId: paper.id,
                      arxivId: paper.arxivId,
                      savedTexts: owner.savedIdeas.map((idea) => idea.text),
                    }
                  : null
              }
            />
          </div>
        ) : null}

        {owner && owner.related.length > 0 ? (
          <section className="mt-8">
            <h2 className="text-xs font-medium text-muted">
              Related in your library
            </h2>
            <ul className="mt-2 flex flex-col gap-2">
              {owner.related.map((related) => (
                <li key={related.arxivId}>
                  <Link
                    href={`/paper/${related.arxivId}`}
                    className="block rounded-[14px] border border-line bg-surface px-4 py-3 transition-colors hover:border-ink"
                  >
                    <span className="text-[15px] leading-snug font-medium">
                      {related.title ?? `arXiv ${related.arxivId}`}
                    </span>
                    {related.note ? (
                      <span className="mt-1 block text-sm leading-relaxed text-muted">
                        {related.note}
                      </span>
                    ) : null}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {paper.abstract ? (
          <details
            className="mt-6 rounded-[14px] border border-line bg-surface px-5 py-4 sm:px-7"
            // Without a brief, the abstract is all there is to read.
            open={paper.analyses.length === 0}
          >
            <summary className="text-[15px] font-medium">Abstract</summary>
            <p className="mt-3 max-w-[68ch] text-base leading-relaxed">
              {paper.abstract}
            </p>
          </details>
        ) : null}

        {owner ? (
          <PaperTools
            paperId={paper.id}
            arxivId={paper.arxivId}
            title={paper.title}
            state={paper.state}
            owner={owner}
          />
        ) : null}
      </article>
    </LensProvider>
  );
}
