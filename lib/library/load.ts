import type { SupabaseServerClient } from "../supabase/server.ts";
import {
  toLibraryPaper,
  type LibraryPaper,
  type OwnerLibraryRow,
  type PublicLibraryRow,
} from "./papers.ts";

// The whole library, newest first. Search and filters work on this list in
// memory: a row is small, and the list is a few hundred papers long.

const PUBLIC_COLUMNS =
  "id, arxiv_id, title, authors, tags, created_at, processing_status, abstract, tldr:brief->>tldr";

const OWNER_COLUMNS = `${PUBLIC_COLUMNS}, verdict, snoozed_until, relevance_label, source, read_at`;

// The database answers with at most this many rows at a time.
const CHUNK_SIZE = 1000;

type Chunk<Row> = { data: Row[] | null; error: { message: string } | null };

async function loadEveryRow<Row>(
  loadChunk: (from: number, to: number) => PromiseLike<Chunk<Row>>,
) {
  const rows: Row[] = [];

  for (let from = 0; ; from += CHUNK_SIZE) {
    const { data, error } = await loadChunk(from, from + CHUNK_SIZE - 1);

    if (error) {
      throw new Error(error.message);
    }

    rows.push(...(data ?? []));

    if ((data ?? []).length < CHUNK_SIZE) {
      return rows;
    }
  }
}

// What a visitor may see. It reads the public view, so nothing private can
// come along.
export async function loadPublicLibrary(
  supabase: SupabaseServerClient,
  now = new Date(),
): Promise<LibraryPaper[]> {
  const rows = await loadEveryRow((from, to) =>
    supabase
      .from("papers_public")
      .select(PUBLIC_COLUMNS)
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to)
      .returns<PublicLibraryRow[]>(),
  );

  return rows.flatMap((row) => toLibraryPaper(row, now) ?? []);
}

// The same list with the owner's facts. Only called once the session has
// been checked.
export async function loadOwnerLibrary(
  supabase: SupabaseServerClient,
  now = new Date(),
): Promise<LibraryPaper[]> {
  const rows = await loadEveryRow((from, to) =>
    supabase
      .from("papers")
      .select(OWNER_COLUMNS)
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to)
      .returns<OwnerLibraryRow[]>(),
  );

  return rows.flatMap((row) => toLibraryPaper(row, now) ?? []);
}
