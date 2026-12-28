"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";

import { saveProject } from "@/app/(main)/paper-actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Segmented } from "@/components/ui/segmented";
import {
  projectIdeaText,
  type BriefProject,
  type BriefView,
  type EarlierSummary,
} from "@/lib/paper/brief-view";
import type { AnalysisChoice } from "@/lib/paper/load";

import { LensSwitch, useLens } from "./lens";

// What there is to read about a paper: the brief, in the technical or the
// plain version, by the model the reader picks when more than one analysed
// the paper. Lines are kept short enough to read comfortably.

const LINK_NAMES: Record<string, string> = {
  code: "Code",
  data: "Data",
  models: "Models",
  project: "Project page",
  other: "Link",
};

// The owner's side of the projects: which are saved, and where to save one.
type ProjectSaving = { paperId: string; savedTexts: string[]; arxivId: string };

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-xs font-medium text-muted">{title}</h2>
      <div className="mt-1.5 max-w-[68ch] text-base leading-relaxed">
        {children}
      </div>
    </section>
  );
}

function Project({
  project,
  plain,
  saving,
}: {
  project: BriefProject;
  plain: boolean;
  saving: ProjectSaving | null;
}) {
  const router = useRouter();
  const [isSaving, startSaving] = useTransition();
  const [failed, setFailed] = useState(false);
  const text = projectIdeaText(project);
  const isSaved = saving?.savedTexts.includes(text) ?? false;

  function save() {
    if (!saving) {
      return;
    }

    setFailed(false);
    startSaving(async () => {
      const result = await saveProject(saving.paperId, text);

      if (!result.ok && result.reason === "signed_out") {
        router.push(`/login?next=/paper/${saving.arxivId}`);
        return;
      }

      setFailed(!result.ok);
    });
  }

  return (
    <li className="rounded-[14px] border border-line p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <p className="font-medium">{project.title}</p>
        {saving ? (
          <Button size="small" disabled={isSaved || isSaving} onClick={save}>
            {isSaved ? "Saved" : isSaving ? "Saving" : "Save project"}
          </Button>
        ) : null}
      </div>
      {plain && project.plain ? (
        <p className="mt-1">{project.plain}</p>
      ) : (
        <>
          {project.idea ? <p className="mt-1">{project.idea}</p> : null}
          {project.gain ? (
            <p className="mt-2">
              <span className="text-sm text-muted">Gain </span>
              {project.gain}
            </p>
          ) : null}
          {project.cost ? (
            <p>
              <span className="text-sm text-muted">Cost </span>
              {project.cost}
            </p>
          ) : null}
        </>
      )}
      {failed ? (
        <p role="alert" className="mt-2 text-sm">
          The project could not be saved. Try again.
        </p>
      ) : null}
    </li>
  );
}

function Brief({
  brief,
  plain,
  saving,
}: {
  brief: BriefView;
  plain: boolean;
  saving: ProjectSaving | null;
}) {
  const summary = (plain && brief.tldrPlain) || brief.tldr;
  const novelty = (plain && brief.noveltyPlain) || brief.novelty;

  return (
    <div className="flex flex-col gap-6">
      {plain && !brief.tldrPlain ? (
        <p className="text-sm text-muted">
          This analysis was written before plain-English versions existed, so
          the technical text is shown.
        </p>
      ) : null}
      {summary ? (
        <Section title="Short summary">
          <p className="text-[17px]">{summary}</p>
        </Section>
      ) : null}
      {novelty ? (
        <Section title="What it adds">
          <p>{novelty}</p>
        </Section>
      ) : null}
      {brief.claims.length > 0 ? (
        <Section title="Claims and evidence">
          <ol className="flex flex-col gap-3">
            {brief.claims.map((entry) => (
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
      {brief.method ? (
        <Section title="How it works">
          <p>{brief.method}</p>
        </Section>
      ) : null}
      {brief.caveats.length > 0 ? (
        <Section title="Reasons for doubt">
          <ul className="flex list-disc flex-col gap-1.5 pl-5">
            {brief.caveats.map((caveat) => (
              <li key={caveat}>{caveat}</li>
            ))}
          </ul>
        </Section>
      ) : null}
      {brief.readingGuide ? (
        <Section title="If you have ten minutes">
          <p>{brief.readingGuide}</p>
        </Section>
      ) : null}
      {brief.projects.length > 0 ? (
        <Section title="Two projects worth trying">
          <ol className="mt-2 flex flex-col gap-2">
            {brief.projects.map((project) => (
              <Project
                key={project.title}
                project={project}
                plain={plain}
                saving={saving}
              />
            ))}
          </ol>
        </Section>
      ) : null}
      {brief.links.length > 0 ? (
        <Section title="Links from the paper">
          <ul className="flex flex-col gap-1">
            {brief.links.map((link) => (
              <li key={link.url}>
                <span className="text-muted">
                  {LINK_NAMES[link.kind] ?? "Link"}:{" "}
                </span>
                <a
                  href={link.url}
                  target="_blank"
                  rel="noreferrer"
                  className="break-all underline underline-offset-4"
                >
                  {link.url}
                </a>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}

function Earlier({
  summary,
  plain,
}: {
  summary: EarlierSummary;
  plain: boolean;
}) {
  const parts = [
    { title: "Summary", text: summary.overview },
    { title: "Contributions", text: summary.contributions },
    { title: "Compared with earlier work", text: summary.priorWork },
  ];

  return (
    <div className="flex flex-col gap-6">
      {parts.map((part) => {
        const text = (plain && part.text.plain) || part.text.technical;

        return text ? (
          <Section key={part.title} title={part.title}>
            <p className="whitespace-pre-wrap">{text}</p>
          </Section>
        ) : null;
      })}
    </div>
  );
}

export function PaperBrief({
  analyses,
  saving,
}: {
  analyses: AnalysisChoice[];
  saving: ProjectSaving | null;
}) {
  const { plain } = useLens();
  const [chosenKey, setChosenKey] = useState<string | null>(null);
  const chosen =
    analyses.find((analysis) => analysis.key === chosenKey) ?? analyses[0];

  if (!chosen) {
    return null;
  }

  return (
    <Card className="p-5 sm:p-7">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        {analyses.length > 1 ? (
          <Segmented
            label="Analysis by"
            options={analyses.map((analysis) => ({
              value: analysis.key,
              label: analysis.label,
            }))}
            value={chosen.key}
            onChange={setChosenKey}
          />
        ) : (
          <p className="text-sm text-muted">Analysis by {chosen.label}</p>
        )}
        <LensSwitch />
      </div>
      {chosen.kind === "brief" ? (
        <Brief brief={chosen.brief} plain={plain} saving={saving} />
      ) : (
        <Earlier summary={chosen.summary} plain={plain} />
      )}
    </Card>
  );
}
