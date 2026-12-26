// What every request to Scholar Inbox's website API shares. The app signs in
// the way a link in a digest email does: with the key in that link, which
// opens a session kept in cookies.

export const SCHOLAR_INBOX_API_URL = "https://api.scholar-inbox.com/api";

export function scholarInboxHeaders(extraHeaders: Record<string, string> = {}) {
  return {
    Accept: "application/json, text/plain, */*",
    Origin: "https://www.scholar-inbox.com",
    Referer: "https://www.scholar-inbox.com/",
    "User-Agent": "PaperLibrary/0.1",
    "X-Client-Fingerprint": "paper-library-server",
    ...extraHeaders,
  };
}

// The cookies a response sets, in the form a later request sends them.
export function cookieHeaderFromResponse(response: Response) {
  const headers = response.headers as Headers & {
    getSetCookie?: () => string[];
  };
  const setCookie =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : response.headers.get("set-cookie")?.split(/,(?=[^;,]+=)/) ?? [];

  return setCookie.map((cookie) => cookie.split(";")[0]).join("; ");
}
