"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { ADMIN_COOKIE_NAME, getAdminCookieOptions } from "@/lib/auth/admin";
import { isLoginBlocked, signInWithPassword } from "@/lib/auth/login";
import { safeNextPath } from "@/lib/auth/next-path";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type SignInState = { error: string | null };

export async function signIn(
  _previous: SignInState,
  formData: FormData,
): Promise<SignInState> {
  const supabase = createSupabaseServerClient();
  const request = { headers: await headers() };

  if (await isLoginBlocked(supabase, request)) {
    return { error: "Too many failed attempts. Try again in 15 minutes." };
  }

  const password = formData.get("password");

  if (typeof password !== "string" || password.length === 0) {
    return { error: "Enter your password." };
  }

  const attempt = await signInWithPassword(supabase, request, password);

  if (attempt.status === "wrong_password") {
    return { error: "That password is not right." };
  }

  if (attempt.status === "not_configured") {
    return { error: "Signing in is not set up on this copy of the app." };
  }

  const cookieStore = await cookies();

  cookieStore.set(ADMIN_COOKIE_NAME, attempt.token, getAdminCookieOptions());

  redirect(safeNextPath(formData.get("next")));
}
