import type { Metadata } from "next";

import { NotFoundMessage } from "@/components/shell/not-found-message";
import { Shell } from "@/components/shell/shell";
import { isOwnerSignedIn } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "Not found · ArXiv Sieve",
};

// An address that leads nowhere. It sits outside the screens' shared frame,
// so it draws the frame itself.
export default async function NotFound() {
  return (
    <Shell signedIn={await isOwnerSignedIn()} counts={null}>
      <NotFoundMessage />
    </Shell>
  );
}
