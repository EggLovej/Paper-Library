import { redirect } from "next/navigation";

import { isOwnerSignedIn } from "@/lib/auth/session";
import { isArxivId } from "@/lib/arxiv";

// The front door. The owner is here to decide, a visitor to look around.
// Older links name a paper as /?paper=2412.07947; they lead to its page.
export default async function Home({ searchParams }: PageProps<"/">) {
  const { paper } = await searchParams;

  if (typeof paper === "string" && isArxivId(paper)) {
    redirect(`/paper/${paper}`);
  }

  redirect((await isOwnerSignedIn()) ? "/triage" : "/library");
}
