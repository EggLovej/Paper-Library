import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { ReadingList } from "@/components/reading/reading-list";
import { isOwnerSignedIn } from "@/lib/auth/session";
import { splitReadingList } from "@/lib/reading/list";
import { loadReadingList, loadSavedProjects } from "@/lib/reading/load";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Reading list · ArXiv Sieve",
};

// What the owner saved, unread first. It is the owner's, so a visitor is
// sent to the login page.
export default async function ReadingPage() {
  if (!(await isOwnerSignedIn())) {
    redirect("/login?next=/reading");
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    throw new Error("The library is not configured.");
  }

  const [papers, projects] = await Promise.all([
    loadReadingList(supabase),
    loadSavedProjects(supabase),
  ]);
  const { unread, read } = splitReadingList(papers);

  return (
    <div className="mx-auto w-full max-w-[720px]">
      <h1 className="sr-only">Reading list</h1>
      <ReadingList unread={unread} read={read} projects={projects} />
    </div>
  );
}
