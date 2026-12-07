import type { SupabaseServerClient } from "../supabase/server.ts";

// The owner's interest profile: a statement in their own words that every
// paper is judged against. It lives in the database, never in the repository.

const INTEREST_PROFILE_KEY = "interest_profile";

export const MAX_PROFILE_LENGTH = 4_000;

export type InterestProfile = {
  statement: string;
  // Goes up by one with every change, so a stored relevance can tell which
  // statement it was judged against.
  version: number;
  updatedAt: string;
};

function toProfile(value: unknown, updatedAt: string): InterestProfile | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const { statement, version } = value as {
    statement?: unknown;
    version?: unknown;
  };

  if (
    typeof statement !== "string" ||
    statement.trim().length === 0 ||
    typeof version !== "number"
  ) {
    return null;
  }

  return { statement, version, updatedAt };
}

export async function loadInterestProfile(
  supabase: SupabaseServerClient,
): Promise<InterestProfile | null> {
  const { data, error } = await supabase
    .from("app_settings")
    .select("value, updated_at")
    .eq("key", INTEREST_PROFILE_KEY)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return data ? toProfile(data.value, data.updated_at) : null;
}

// Stores the statement. The version only changes when the wording does, so
// saving the same text twice does not send every paper to be judged again.
export async function saveInterestProfile(
  supabase: SupabaseServerClient,
  statement: string,
) {
  const trimmedStatement = statement.trim();
  const current = await loadInterestProfile(supabase);

  if (current && current.statement === trimmedStatement) {
    return { profile: current, changed: false };
  }

  const updatedAt = new Date().toISOString();
  const version = (current?.version ?? 0) + 1;
  const { error } = await supabase.from("app_settings").upsert({
    key: INTEREST_PROFILE_KEY,
    value: { statement: trimmedStatement, version },
    updated_at: updatedAt,
  });

  if (error) {
    throw new Error(error.message);
  }

  return {
    profile: { statement: trimmedStatement, version, updatedAt },
    changed: true,
  };
}
