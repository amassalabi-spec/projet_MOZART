export function POST(request: Request) {
  const supplied = request.headers.get("x-request-id");
  const requestId = supplied && /^[\w.:-]{1,128}$/.test(supplied) ? supplied : crypto.randomUUID();
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Request-Id": requestId,
  });
  if (!process.env.WEB_ORIGIN || request.headers.get("origin") !== process.env.WEB_ORIGIN) {
    headers.set("Content-Type", "application/problem+json");
    return Response.json({
      type: "about:blank", title: "Origine refusée", detail: "Origine de déconnexion non autorisée.",
      status: 403, instance: new URL(request.url).pathname, requestId,
    }, { status: 403, headers });
  }
  headers.set("Set-Cookie", "__Host-mozart=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax");
  return new Response(null, { status: 204, headers });
}
