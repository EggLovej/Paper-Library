import Link from "next/link";

import { Pill } from "@/components/ui/pill";
import { StatusPill } from "@/components/ui/status-pill";
import { formatDay, type LibraryPaper } from "@/lib/library/papers";
import { formatAuthors } from "@/lib/triage/cards";

// One paper in a list: its title, who wrote it, when it was added and, for
// the owner, where it stands.
export function PaperRow({ paper }: { paper: LibraryPaper }) {
  const facts = [formatAuthors(paper.authors), formatDay(paper.addedAt)].filter(
    Boolean,
  );

  return (
    <li>
      <Link
        href={`/paper/${paper.arxivId}`}
        className="block rounded-[14px] border border-line bg-surface px-4 py-3.5 transition-colors hover:border-ink"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-[15px] leading-snug font-medium">{paper.title}</h2>
          {paper.owner ? (
            <StatusPill status={paper.owner.status} />
          ) : paper.state === "in_progress" ? (
            <Pill tone="grey">Being read</Pill>
          ) : null}
        </div>
        {facts.length > 0 ? (
          <p className="mt-1 text-sm text-muted">{facts.join(" · ")}</p>
        ) : null}
      </Link>
    </li>
  );
}
