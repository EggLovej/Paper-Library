// A request, or the headers a page or a server action reads.
export type HeaderSource = { headers: { get(name: string): string | null } };

export function getRequestIp(request: HeaderSource) {
  const forwardedFor = request.headers.get("x-forwarded-for");

  if (forwardedFor) {
    return forwardedFor.split(",")[0]?.trim() ?? null;
  }

  return (
    request.headers.get("x-real-ip") ??
    request.headers.get("cf-connecting-ip") ??
    null
  );
}

export function getRequestUserAgent(request: HeaderSource) {
  return request.headers.get("user-agent");
}

export function getRequestIdentifier(request: HeaderSource) {
  return getRequestIp(request) ?? "unknown";
}
