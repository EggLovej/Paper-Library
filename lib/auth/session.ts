import { cookies } from "next/headers";

import { ADMIN_COOKIE_NAME, verifyAdminSessionToken } from "./admin";

// Whether the request comes from the signed-in owner. For pages and server
// actions, which read cookies through next/headers.
export async function isOwnerSignedIn() {
  const cookieStore = await cookies();

  return verifyAdminSessionToken(cookieStore.get(ADMIN_COOKIE_NAME)?.value);
}
