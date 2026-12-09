// The address the app is reached at, for links that are built outside of a
// request (in the worker, for example).
export function getAppBaseUrl() {
  const configuredUrl =
    process.env.APP_BASE_URL ?? process.env.NEXT_PUBLIC_APP_URL;

  if (configuredUrl) {
    return configuredUrl.trim().replace(/^["']|["']$/g, "").replace(/\/+$/, "");
  }

  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }

  return "http://localhost:3000";
}
