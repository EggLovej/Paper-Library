"use client";

import { useEffect } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

// Shown in place of a screen that could not be loaded.
export default function ScreenError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto w-full max-w-[470px]">
      <Card variant="focus" className="p-6">
        <h1 className="text-xl font-medium">This screen could not be loaded</h1>
        <p className="mt-2 text-[15px] leading-relaxed text-muted">
          Nothing was changed. The library may be unreachable for a moment.
        </p>
        <Button className="mt-5" onClick={() => unstable_retry()}>
          Try again
        </Button>
      </Card>
    </div>
  );
}
