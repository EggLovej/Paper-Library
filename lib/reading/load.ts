import type { SupabaseServerClient } from "../supabase/server.ts";
import {
  toReadingPaper,
  type ReadingPaper,
  type ReadingRow,
  type SavedProject,
} from "./list.ts";

// The owner's reading list and saved projects. Only called once the session
// has been checked.

type ProjectPaper = { arxiv_id: string; title: string | null };

type ProjectRow = {
  id: string;
  idea_text: string;
  created_at: string | null;
  // The database client types a joined row as one row or a list of them.
  paper: ProjectPaper | ProjectPaper[] | null;
};

export async function loadReadingList(
  supabase: SupabaseServerClient,
): Promise<ReadingPaper[]> {
  const { data, error } = await supabase
    .from("papers")
    .select("id, arxiv_id, title, authors, verdict_at, read_at, tldr:brief->>tldr")
    .eq("verdict", "save")
    .returns<ReadingRow[]>();

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []).map(toReadingPaper);
}

export async function loadSavedProjects(
  supabase: SupabaseServerClient,
): Promise<SavedProject[]> {
  const { data, error } = await supabase
    .from("saved_project_ideas")
    .select("id, idea_text, created_at, paper:papers (arxiv_id, title)")
    .order("created_at", { ascending: false })
    .returns<ProjectRow[]>();

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []).map((row) => {
    const paper = Array.isArray(row.paper) ? (row.paper[0] ?? null) : row.paper;

    return {
      id: row.id,
      text: row.idea_text,
      savedAt: row.created_at,
      paper: paper
        ? {
            arxivId: paper.arxiv_id,
            title: paper.title?.trim() || `arXiv ${paper.arxiv_id}`,
          }
        : null,
    };
  });
}
