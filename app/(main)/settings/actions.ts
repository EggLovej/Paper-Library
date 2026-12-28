"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { ADMIN_COOKIE_NAME, getAdminCookieOptions } from "@/lib/auth/admin";
import { logAdminAuditEvent } from "@/lib/auth/audit";
import { isOwnerSignedIn } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// Ends the owner's session on this device and leads to the library, which
// is what a visitor sees.
export async function signOut() {
  // Anyone can post to a server action. Without a session there is nothing
  // to end and nothing to note.
  if (!(await isOwnerSignedIn())) {
    redirect("/library");
  }

  await logAdminAuditEvent(
    createSupabaseServerClient(),
    { headers: await headers() },
    { action: "admin_logout" },
  );

  // The cookie is replaced by one that has already run out. It carries the
  // same attributes as the one it replaces, or the browser would keep that.
  (await cookies()).set(ADMIN_COOKIE_NAME, "", {
    ...getAdminCookieOptions(),
    maxAge: 0,
  });

  redirect("/library");
}
