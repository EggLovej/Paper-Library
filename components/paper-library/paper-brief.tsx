import type { Brief } from "@/lib/analysis/schema";

import type { PaperRelevance } from "./types";

const RELEVANCE_HEADINGS: Record<PaperRelevance["label"], string> = {
  read: "Worth reading",
  skim: "Worth a skim",
  skip: "Probably a skip",
};

const HEADING_CLASSES =
  "text-xs font-semibold uppercase tracking-wide text-[var(--desk-muted)]";
const TEXT_CLASSES = "mt-2 text-base leading-7 text-[var(--desk-ink)]";
const CARD_CLASSES =
  "rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface)] p-6";

// The text a project idea is saved under.
function getProjectIdeaText(project: NonNullable<Brief["projects"]>[number]) {
  return `${project.title}: ${project.idea}`;
}

// The four things a reader wants first: the verdict (for the signed-in owner),
// a short summary, what the paper adds, and two projects worth trying. With
// `plain`, every part is shown in its plain-English version.
export function PaperBrief({
  brief,
  relevance,
  titleByArxivId,
  plain,
  isAdmin,
  savedProjectIdeaTexts,
  busyProjectIdeaTexts,
  onSaveProjectIdea,
}: {
  brief: Brief;
  relevance?: PaperRelevance | null;
  titleByArxivId: Map<string, string>;
  plain: boolean;
  isAdmin: boolean;
  savedProjectIdeaTexts: Set<string>;
  busyProjectIdeaTexts: Set<string>;
  onSaveProjectIdea: (ideaText: string) => void;
}) {
  const projects = brief.projects ?? [];
  // Analyses from before the plain-English versions existed only have the
  // technical text.
  const lacksPlainVersion = plain && !brief.tldr_plain;

  return (
    <article className={CARD_CLASSES}>
      {relevance ? (
        <section className="mb-7 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-200">
            Verdict · {RELEVANCE_HEADINGS[relevance.label] ?? relevance.label}
          </h3>
          <p className="mt-1 text-base leading-7 text-amber-950 dark:text-amber-50">
            {(plain && relevance.reason_plain) || relevance.reason}
          </p>
        </section>
      ) : null}

      {lacksPlainVersion ? (
        <p className="mb-7 rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface-2)] p-4 text-sm leading-6 text-[var(--desk-muted)]">
          This analysis was written before plain-English versions existed, so
          the technical text is shown.
          {isAdmin ? " Analyze the paper again to get them." : ""}
        </p>
      ) : null}

      <h3 className={HEADING_CLASSES}>Short summary</h3>
      <p className="mt-2 text-lg leading-8 text-[var(--desk-ink)]">
        {(plain && brief.tldr_plain) || brief.tldr}
      </p>

      <h3 className={`mt-7 ${HEADING_CLASSES}`}>What it adds</h3>
      <p className={TEXT_CLASSES}>
        {(plain && brief.novelty_plain) || brief.novelty}
      </p>

      <h3 className={`mt-7 ${HEADING_CLASSES}`}>Two projects worth trying</h3>
      {projects.length > 0 ? (
        <ol className="mt-3 grid gap-3">
          {projects.map((project) => {
            const ideaText = getProjectIdeaText(project);
            const isSaved = savedProjectIdeaTexts.has(ideaText);
            const isSaving = busyProjectIdeaTexts.has(ideaText);

            return (
              <li
                key={project.title}
                className="rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface-2)] p-4 text-base leading-7 text-[var(--desk-ink)]"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <p className="font-medium">{project.title}</p>
                  {isAdmin ? (
                    <button
                      type="button"
                      disabled={isSaved || isSaving}
                      onClick={() => onSaveProjectIdea(ideaText)}
                      className="min-h-9 rounded-md border border-[var(--desk-border)] bg-[var(--desk-surface)] px-3 text-sm font-medium text-[var(--desk-accent)] transition hover:bg-[var(--desk-surface-2)] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {isSaved ? "Saved" : isSaving ? "Saving" : "Save project"}
                    </button>
                  ) : null}
                </div>
                {plain ? (
                  <p className="mt-1">{project.plain}</p>
                ) : (
                  <>
                    <p className="mt-1">{project.idea}</p>
                    <p className="mt-2">
                      <span className="text-sm font-semibold text-[var(--desk-muted)]">
                        Gain{" "}
                      </span>
                      {project.gain}
                    </p>
                    <p>
                      <span className="text-sm font-semibold text-[var(--desk-muted)]">
                        Cost{" "}
                      </span>
                      {project.cost}
                    </p>
                  </>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className={`${TEXT_CLASSES} text-[var(--desk-muted)]`}>
          This analysis was written before project ideas were part of it.
          {isAdmin ? " Analyze the paper again to get them." : ""}
        </p>
      )}

      {relevance && relevance.related.length > 0 ? (
        <>
          <h3 className={`mt-7 ${HEADING_CLASSES}`}>Related in your library</h3>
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

// For checking the paper against its own evidence: the claims with where to
// find them, the method, reasons for doubt, and what to read in ten minutes.
export function PaperCloserLook({ brief }: { brief: Brief }) {
  return (
    <article className={CARD_CLASSES}>
      {brief.claims.length > 0 ? (
        <>
          <h3 className={HEADING_CLASSES}>What it claims</h3>
          <ul className="mb-7 mt-2 space-y-4">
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
          <h3 className={`mt-7 ${HEADING_CLASSES}`}>Reasons for doubt</h3>
          <ul className="mt-2 list-disc space-y-2 pl-5 text-base leading-7 text-[var(--desk-ink)]">
            {brief.caveats.map((caveat) => (
              <li key={caveat}>{caveat}</li>
            ))}
          </ul>
        </>
      ) : null}

      <h3 className={`mt-7 ${HEADING_CLASSES}`}>If you have ten minutes</h3>
      <p className={TEXT_CLASSES}>{brief.reading_guide}</p>

      {brief.links.length > 0 ? (
        <>
          <h3 className={`mt-7 ${HEADING_CLASSES}`}>Links</h3>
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
    </article>
  );
}
