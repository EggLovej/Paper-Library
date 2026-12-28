import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { LoginForm } from "@/components/shell/login-form";
import { Shell } from "@/components/shell/shell";
import { Card } from "@/components/ui/card";
import { safeNextPath } from "@/lib/auth/next-path";
import { isOwnerSignedIn } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "Sign in · ArXiv Sieve",
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { next } = await searchParams;
  const nextPath = safeNextPath(next);

  if (await isOwnerSignedIn()) {
    redirect(nextPath);
  }

  return (
    <Shell signedIn={false} counts={null} catchUp={false}>
      <div className="mx-auto w-full max-w-[400px] pt-6 sm:pt-10">
        <Card variant="focus" className="p-6">
          <h1 className="text-2xl font-medium tracking-tight">Sign in</h1>
          <p className="mt-2 text-[15px] leading-relaxed text-muted">
            The library is open to everyone. Signing in is for its owner, who
            decides which papers to keep.
          </p>
          <LoginForm nextPath={nextPath} />
        </Card>
      </div>
    </Shell>
  );
}
