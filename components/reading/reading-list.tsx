"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { markPaperRead, removeProject } from "@/app/(main)/paper-actions";
import { Button, buttonClasses } from "@/components/ui/button";
import type { ActionResult } from "@/lib/auth/owner-action";
import { formatDay } from "@/lib/library/papers";
import {
  splitProjectText,
  type ReadingPaper,
  type SavedProject,
} from "@/lib/reading/list";

// What the owner saved: unread papers on top, read ones folded away below,
// then the projects kept from papers' briefs.

// Runs one of the owner's actions for a row and says so when it fails.
function useRowAction() {
  const router = useRouter();
  const [isWorking, startWork] = useTransition();
  const [failed, setFailed] = useState(false);

  function run(action: () => Promise<ActionResult>) {
    setFailed(false);
    startWork(async () => {
      const result = await action();

      if (!result.ok && result.reason === "signed_out") {
        router.push("/login?next=/reading");
        return;
      }

      // A row that is gone on the server is gone here after the next look.
      if (!result.ok && result.reason === "not_found") {
        router.refresh();
        return;
      }

      setFailed(!result.ok);
    });
  }

  return { isWorking, failed, run };
}

function PaperRow({ paper }: { paper: ReadingPaper }) {
  const { isWorking, failed, run } = useRowAction();
  const isRead = paper.readAt !== null;
  const facts = [
    paper.authors,
    isRead
      ? `Read ${formatDay(paper.readAt)}`
      : paper.savedAt
        ? `Saved ${formatDay(paper.savedAt)}`
        : null,
  ].filter(Boolean);

  return (
    <li className="rounded-[14px] border border-line bg-surface px-4 py-3.5">
      <h3 className="text-[15px] leading-snug font-medium">
        <Link
          href={`/paper/${paper.arxivId}`}
          className="underline-offset-4 hover:underline"
        >
          {paper.title}
        </Link>
      </h3>
      {facts.length > 0 ? (
        <p className="mt-1 text-sm text-muted">{facts.join(" · ")}</p>
      ) : null}
      {paper.tldr && !isRead ? (
        <p className="mt-2 line-clamp-3 text-[15px] leading-relaxed">
          {paper.tldr}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <a
          href={paper.pdfUrl}
          target="_blank"
          rel="noreferrer"
          className={buttonClasses({ size: "small" })}
        >
          Open PDF
        </a>
        <Button
          size="small"
          disabled={isWorking}
          onClick={() => run(() => markPaperRead(paper.id, !isRead))}
        >
          {isRead ? "Mark as unread" : "Mark as read"}
        </Button>
        {failed ? (
          <span role="alert" className="text-sm">
            That could not be saved. Try again.
          </span>
        ) : null}
      </div>
    </li>
  );
}

function ProjectRow({ project }: { project: SavedProject }) {
  const { isWorking, failed, run } = useRowAction();
  const { title, idea } = splitProjectText(project.text);

  return (
    <li className="rounded-[14px] border border-line bg-surface px-4 py-3.5">
      <h3 className="text-[15px] leading-snug font-medium">{title}</h3>
      {idea ? (
        <p className="mt-1 text-[15px] leading-relaxed">{idea}</p>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {project.paper ? (
          <p className="min-w-0 text-sm text-muted">
            From{" "}
            <Link
              href={`/paper/${project.paper.arxivId}`}
              className="underline underline-offset-4 hover:text-ink"
            >
              {project.paper.title}
            </Link>
          </p>
        ) : (
          <span />
        )}
        <Button
          size="small"
          disabled={isWorking}
          onClick={() => run(() => removeProject(project.id))}
        >
          Remove
        </Button>
      </div>
      {failed ? (
        <p role="alert" className="mt-2 text-sm">
          The project could not be removed. Try again.
        </p>
      ) : null}
    </li>
  );
}

export function ReadingList({
  unread,
  read,
  projects,
}: {
  unread: ReadingPaper[];
  read: ReadingPaper[];
  projects: SavedProject[];
}) {
  return (
    <>
      <section aria-labelledby="to-read">
        <h2 id="to-read" className="text-sm text-muted">
          {unread.length === 0
            ? "To read"
            : `To read · ${unread.length} ${unread.length === 1 ? "paper" : "papers"}`}
        </h2>
        {unread.length > 0 ? (
          <ul className="mt-3 flex flex-col gap-2">
            {unread.map((paper) => (
              <PaperRow key={paper.id} paper={paper} />
            ))}
          </ul>
        ) : (
          <p className="mt-3 rounded-[14px] border border-line bg-surface px-4 py-6 text-center text-[15px] text-muted">
            {read.length > 0
              ? "You have read everything you saved."
              : "Nothing saved yet. Papers you save in Triage appear here."}
          </p>
        )}
      </section>

      {read.length > 0 ? (
        <details className="mt-8">
          <summary className="text-sm text-muted hover:text-ink">
            Read · {read.length} {read.length === 1 ? "paper" : "papers"}
          </summary>
          <ul className="mt-3 flex flex-col gap-2">
            {read.map((paper) => (
              <PaperRow key={paper.id} paper={paper} />
            ))}
          </ul>
        </details>
      ) : null}

      {projects.length > 0 ? (
        <section aria-labelledby="saved-projects" className="mt-10">
          <h2 id="saved-projects" className="text-sm text-muted">
            Projects worth trying · {projects.length}
          </h2>
          <ul className="mt-3 flex flex-col gap-2">
            {projects.map((project) => (
              <ProjectRow key={project.id} project={project} />
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
