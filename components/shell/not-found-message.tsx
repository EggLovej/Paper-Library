import Link from "next/link";

import { buttonClasses } from "@/components/ui/button";

export function NotFoundMessage() {
  return (
    <div className="mx-auto w-full max-w-[470px] pt-10 text-center">
      <h1 className="text-2xl font-medium tracking-tight">
        This page does not exist
      </h1>
      <p className="mt-2 text-[15px] leading-relaxed text-muted">
        The paper may have been removed from the library, or the address has a
        typo.
      </p>
      <Link href="/library" className={`${buttonClasses()} mt-6`}>
        Open the library
      </Link>
    </div>
  );
}
