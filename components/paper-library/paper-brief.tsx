import type { Brief } from "@/lib/analysis/schema";

import type { PaperRelevance } from "./types";

const RELEVANCE_HEADINGS: Record<PaperRelevance["label"], string> = {
  read: "Worth reading",
  skim: "Worth a skim",
  skip: "Probably a skip",
};

const HEADING_CLASSES =
  "mt-7 text-xs font-semibold uppercase tracking-wide text-[var(--desk-muted)]";
const TEXT_CLASSES = "mt-2 text-base leading-7 text-[var(--desk-ink)]";

// The brief of a paper and, for the signed-in owner, why it matters to them.
export function PaperBrief({
  brief,
  relevance,
  titleByArxivId,
}: {
  brief: Brief;
  relevance?: PaperRelevance | null;
  titleByArxivId: Map<string, string>;
}) {
  return (
    <article className="rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface)] p-6">
      {relevance ? (
        <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950">
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-200">
            {RELEVANCE_HEADINGS[relevance.label] ?? relevance.label}
          </p>
          <p className="mt-1 text-base leading-7 text-amber-950 dark:text-amber-50">
            {relevance.reason}
          </p>
        </div>
      ) : null}

      <p className="text-lg leading-8 text-[var(--desk-ink)]">{brief.tldr}</p>

      {brief.claims.length > 0 ? (
        <>
          <h3 className={HEADING_CLASSES}>What it claims</h3>
          <ul className="mt-2 space-y-4">
            {brief.claims.map((claim) => (
              <li key={claim.claim} className="text-base leading-7">
                <p className="font-medium text-[var(--desk-ink)]">
                  {claim.claim}
                </p>
                <p className="text-[var(--desk-ink)]">
                  {claim.evidence}{" "}
                  <span className="text-sm text-[var(--desk-muted)]">
                    ({claim.where})
                  </span>
                </p>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <h3 className={HEADING_CLASSES}>How it works</h3>
      <p className={TEXT_CLASSES}>{brief.method}</p>

      {brief.caveats.length > 0 ? (
        <>
          <h3 className={HEADING_CLASSES}>Reasons for doubt</h3>
          <ul className="mt-2 list-disc space-y-2 pl-5 text-base leading-7 text-[var(--desk-ink)]">
            {brief.caveats.map((caveat) => (
              <li key={caveat}>{caveat}</li>
            ))}
          </ul>
        </>
      ) : null}

      <h3 className={HEADING_CLASSES}>What is new</h3>
      <p className={TEXT_CLASSES}>{brief.novelty}</p>

      <h3 className={HEADING_CLASSES}>If you have ten minutes</h3>
      <p className={TEXT_CLASSES}>{brief.reading_guide}</p>

      {relevance && relevance.related.length > 0 ? (
        <>
          <h3 className={HEADING_CLASSES}>Related in your library</h3>
          <ul className="mt-2 space-y-2 text-base leading-7 text-[var(--desk-ink)]">
            {relevance.related.map((related) => (
              <li key={related.arxiv_id}>
                <span className="font-medium">
                  {titleByArxivId.get(related.arxiv_id) ??
                    `arXiv ${related.arxiv_id}`}
                </span>
                <span className="text-[var(--desk-muted)]">
                  {" "}
                  · {related.note}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {brief.links.length > 0 ? (
        <>
          <h3 className={HEADING_CLASSES}>Links</h3>
          <ul className="mt-2 space-y-1 text-base leading-7">
            {brief.links.map((link) => (
              <li key={link.url}>
                <span className="text-[var(--desk-muted)]">{link.kind}: </span>
                <a
                  href={link.url}
                  target="_blank"
                  rel="noreferrer"
                  className="break-all text-[var(--desk-accent)] underline-offset-2 hover:underline"
                >
                  {link.url}
                </a>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {brief.tags.length > 0 ? (
        <p className="mt-7 flex flex-wrap gap-2">
          {brief.tags.map((tag) => (
            <span
              key={tag}
              className="rounded-full bg-[var(--desk-surface-2)] px-2.5 py-1 text-xs font-medium text-[var(--desk-muted)] ring-1 ring-inset ring-[var(--desk-border)]"
            >
              {tag}
            </span>
          ))}
        </p>
      ) : null}
    </article>
  );
}
