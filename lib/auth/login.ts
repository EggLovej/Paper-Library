import type { SupabaseServerClient } from "@/lib/supabase/server";

import { createAdminSessionToken, isValidAdminPassword } from "./admin";
import { logAdminAuditEvent } from "./audit";
import { isLoginRateLimited, recordLoginAttempt } from "./login-rate-limit";
import { getRequestIdentifier, type HeaderSource } from "./request-metadata";

// Signing in, for the login route and the login page alike: the limit on
// failed attempts, the password check and the audit trail.

// True when this visitor has failed too often to try again yet.
export async function isLoginBlocked(
  supabase: SupabaseServerClient | null,
  request: HeaderSource,
) {
  const identifier = getRequestIdentifier(request);

  if (!(await isLoginRateLimited(supabase, identifier))) {
    return false;
  }

  await logAdminAuditEvent(supabase, request, {
    action: "admin_login_rate_limited",
    metadata: { identifier },
  });

  return true;
}

export type PasswordSignIn =
  | { status: "signed_in"; token: string }
  | { status: "wrong_password" }
  | { status: "not_configured"; message: string };

export async function signInWithPassword(
  supabase: SupabaseServerClient | null,
  request: HeaderSource,
  password: string,
): Promise<PasswordSignIn> {
  const identifier = getRequestIdentifier(request);

  try {
    if (!isValidAdminPassword(password)) {
      await recordLoginAttempt({ supabase, identifier, success: false });
      await logAdminAuditEvent(supabase, request, {
        action: "admin_login_failed",
        metadata: { identifier },
      });

      return { status: "wrong_password" };
    }

    await recordLoginAttempt({ supabase, identifier, success: true });
    await logAdminAuditEvent(supabase, request, {
      action: "admin_login_succeeded",
      metadata: { identifier },
    });

    return { status: "signed_in", token: createAdminSessionToken() };
  } catch (error) {
    return {
      status: "not_configured",
      message:
        error instanceof Error ? error.message : "Admin auth is not configured.",
    };
  }
}
