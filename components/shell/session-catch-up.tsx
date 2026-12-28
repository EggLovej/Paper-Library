"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

// The session cookie is not sent when the owner arrives from another site,
// for example from a paper's card in Telegram, so the server draws that
// first page as for a visitor. The page itself can ask: if the owner is
// signed in after all, it is drawn again with what is theirs.
export function SessionCatchUp() {
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;

    fetch("/api/auth/session")
      .then((response) => (response.ok ? response.json() : null))
      .then((session: { isAdmin?: boolean } | null) => {
        if (!cancelled && session?.isAdmin) {
          router.refresh();
        }
      })
      .catch(() => {
        // The page stays as it is: a visitor's.
      });

    return () => {
      cancelled = true;
    };
  }, [router]);

  return null;
}
