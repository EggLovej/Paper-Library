import { headers } from "next/headers";

import {
  createSupabaseServerClient,
  type SupabaseServerClient,
} from "@/lib/supabase/server";

import type { HeaderSource } from "./request-metadata";
import { isOwnerSignedIn } from "./session";

// Anyone can post to a server action, with any arguments. Each action
// therefore starts here: nothing is touched unless the request carries the
// owner's session.

export type ActionFailure = {
  ok: false;
  reason: "signed_out" | "not_found" | "failed";
  // Words for the owner, when there is something more useful to say than
  // "that did not work".
  message?: string;
};

export type ActionResult<Extra = object> = ({ ok: true } & Extra) | ActionFailure;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Whether a value an action was given can be the id of a row.
export function isRowId(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export async function startOwnerAction(): Promise<
  | {
      ok: true;
      supabase: SupabaseServerClient;
      // Where the request came from, for the audit trail.
      request: HeaderSource;
    }
  | ActionFailure
> {
  if (!(await isOwnerSignedIn())) {
    return { ok: false, reason: "signed_out" };
  }

  const supabase = createSupabaseServerClient();

  if (!supabase) {
    return { ok: false, reason: "failed" };
  }

  return { ok: true, supabase, request: { headers: await headers() } };
}
