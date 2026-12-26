import {
  createAdminCookie,
  forbiddenOriginResponse,
  isTrustedOriginRequest,
} from "@/lib/auth/admin";
import { invalidJsonResponse } from "@/lib/api/responses";
import { isLoginBlocked, signInWithPassword } from "@/lib/auth/login";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

type LoginRequestBody = {
  password?: unknown;
};

export async function POST(request: Request) {
  if (!isTrustedOriginRequest(request)) {
    return forbiddenOriginResponse();
  }

  const supabase = createSupabaseServerClient();

  if (await isLoginBlocked(supabase, request)) {
    return Response.json(
      { error: "Too many failed login attempts. Try again later." },
      { status: 429 },
    );
  }

  let body: LoginRequestBody;

  try {
    body = (await request.json()) as LoginRequestBody;
  } catch {
    return invalidJsonResponse();
  }

  if (typeof body.password !== "string" || body.password.length === 0) {
    return Response.json({ error: "Password is required." }, { status: 400 });
  }

  const attempt = await signInWithPassword(supabase, request, body.password);

  if (attempt.status === "wrong_password") {
    return Response.json({ error: "Invalid password." }, { status: 401 });
  }

  if (attempt.status === "not_configured") {
    return Response.json({ error: attempt.message }, { status: 500 });
  }

  return Response.json(
    { isAdmin: true },
    { headers: { "Set-Cookie": createAdminCookie(attempt.token) } },
  );
}
