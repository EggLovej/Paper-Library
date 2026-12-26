import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { TriageDeck } from "@/components/triage/triage-deck";
import { isOwnerSignedIn } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadTriageCards } from "@/lib/triage/load";

export const metadata: Metadata = {
  title: "Triage · ArXiv Sieve",
};

// The owner's queue: every paper that waits for a decision, one at a time.
// It carries the private relevance notes, so nobody else gets past the login.
export default async function TriagePage() {
  if (!(await isOwnerSignedIn())) {
    redirect("/login?next=/triage");
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    throw new Error("The library is not configured.");
  }

  return <TriageDeck cards={await loadTriageCards(supabase)} />;
}
