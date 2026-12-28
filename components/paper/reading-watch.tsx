"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

const LOOK_EVERY_MS = 8_000;

// While a paper is being read, its page looks again every few seconds, so
// the brief appears by itself when it is done.
export function ReadingWatch() {
  const router = useRouter();

  useEffect(() => {
    const interval = window.setInterval(() => {
      // A page nobody is looking at does not need to keep asking.
      if (document.visibilityState === "visible") {
        router.refresh();
      }
    }, LOOK_EVERY_MS);

    return () => {
      window.clearInterval(interval);
    };
  }, [router]);

  return null;
}
