"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";

import { signIn, type SignInState } from "@/app/login/actions";
import { Button } from "@/components/ui/button";

const NO_ERROR: SignInState = { error: null };

export function LoginForm({ nextPath }: { nextPath: string }) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(signIn, NO_ERROR);

  // The session cookie is not sent when the owner arrives from another site,
  // for example from a link in Telegram, so the server takes them for a
  // visitor and shows this form. A request from this page does carry it.
  useEffect(() => {
    let cancelled = false;

    fetch("/api/auth/session")
      .then((response) => (response.ok ? response.json() : null))
      .then((session: { isAdmin?: boolean } | null) => {
        if (!cancelled && session?.isAdmin === true) {
          router.replace(nextPath);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [router, nextPath]);

  return (
    <form action={formAction} className="mt-5 flex flex-col gap-3">
      <input type="hidden" name="next" value={nextPath} />
      <label htmlFor="password" className="text-sm font-medium">
        Password
      </label>
      <input
        id="password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
        aria-describedby={state.error ? "sign-in-error" : undefined}
        className="h-11 rounded-full border border-ink bg-surface px-4 text-[15px] text-ink"
      />
      {state.error ? (
        <p id="sign-in-error" role="alert" className="text-sm">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" variant="filled" disabled={pending} className="mt-2">
        {pending ? "Signing in" : "Sign in"}
      </Button>
    </form>
  );
}
