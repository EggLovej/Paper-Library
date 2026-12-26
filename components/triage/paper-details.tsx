import type { ReactNode } from "react";

import type { PaperDetails } from "@/lib/triage/cards";

// The rest of a paper's brief, under the card.

export type DetailsState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; details: PaperDetails };

const LINK_NAMES: Record<string, string> = {
  code: "Code",
  data: "Data",
  models: "Models",
  project: "Project page",
  other: "Link",
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-xs font-medium text-muted">{title}</h2>
      <div className="mt-1.5 text-[15px] leading-relaxed">{children}</div>
    </section>
  );
}

export function PaperDetailsView({ state }: { state: DetailsState }) {
  if (state.status !== "ready") {
    return (
      <p
        role="status"
        className="mt-5 border-t border-line pt-5 text-sm text-muted"
      >
        {state.status === "loading"
          ? "Loading the details"
          : "The details could not be loaded. Press D to try again."}
      </p>
    );
  }

  const { details } = state;

  return (
    <div className="mt-5 flex flex-col gap-5 border-t border-line pt-5">
      {details.plain ? (
        <Section title="In plain English">
          <p>{details.plain}</p>
        </Section>
      ) : null}
      {details.claims.length > 0 ? (
        <Section title="Claims and evidence">
          <ol className="flex flex-col gap-3">
            {details.claims.map((entry) => (
              <li key={entry.claim}>
                <p className="font-medium">{entry.claim}</p>
                {entry.evidence ? (
                  <p className="mt-0.5">
                    {entry.evidence}
                    {entry.where ? (
                      <span className="text-muted"> ({entry.where})</span>
                    ) : null}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        </Section>
      ) : null}
      {details.caveats.length > 0 ? (
        <Section title="Reasons for doubt">
          <ul className="flex list-disc flex-col gap-1.5 pl-5">
            {details.caveats.map((caveat) => (
              <li key={caveat}>{caveat}</li>
            ))}
          </ul>
        </Section>
      ) : null}
      {details.method ? (
        <Section title="How it works">
          <p>{details.method}</p>
        </Section>
      ) : null}
      {details.novelty ? (
        <Section title="What is new">
          <p>{details.novelty}</p>
        </Section>
      ) : null}
      {details.readingGuide ? (
        <Section title="If you have ten minutes">
          <p>{details.readingGuide}</p>
        </Section>
      ) : null}
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <a
          href={details.abstractUrl}
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-4"
        >
          Abstract on arXiv
        </a>
        {details.links.map((link) => (
          <a
            key={link.url}
            href={link.url}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-4"
          >
            {LINK_NAMES[link.kind] ?? "Link"}
          </a>
        ))}
      </p>
    </div>
  );
}
