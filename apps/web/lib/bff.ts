type Config = { gateway?: string; origin?: string };
const session = "__Host-mozart";
const login = "/api/v1/auth/connexion";
const signup = "/api/v1/auth/inscription";

// Liste fermée des routes de docs/contracts/api.md. Les segments restent opaques.
const routes = [
  ["POST", /^auth\/(connexion|inscription)$/],
  ["GET", /^auth\/moi$/],
  ["GET", /^livres(\/[\w-]+(\/chapitres(\/\d+)?)?)?$/],
  ["GET", /^sources\/oeuvres$/],
  ["POST", /^sources\/[\w-]+\/oeuvres\/[\w-]+\/imports$/],
  ["POST", /^bibliotheque\/imports$/],
  ["GET", /^bibliotheque(\/(?!imports$)[\w-]+)?$/],
  ["GET", /^(imports|resultats|medias)\/[\w-]+$/],
  ["POST", /^requetes$/],
  ["GET", /^requetes(\/[\w-]+)?$/],
] as const;

export function timeoutFor(path: string) {
  return path.endsWith("/imports") ? 10_000 : 3_000;
}

function validToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._~-]{1,3800}$/.test(value);
}

function readToken(cookie: string) {
  const value = cookie.split(";").map(s => s.trim())
    .find(s => s.startsWith(session + "="))?.slice(session.length + 1);
  return validToken(value) ? value : undefined;
}

// Filtrer aussi les extensions de Problem Details et les objets imbriqués.
async function publicJson(response: Response, token?: string) {
  return JSON.parse(await response.text(), (key, value) => {
    if (/^(?:(?:access|refresh|id|session)[_-]?)?token$|^(jwt|authorization|password)$/i.test(key)) {
      return undefined;
    }
    if (token && typeof value === "string" && (value === token || value.includes("Bearer " + token)
        || (token.length >= 16 && value.includes(token)))) return "[masqué]";
    return value;
  });
}

export async function handle(req: Request, config: Config) {
  const { pathname, search } = new URL(req.url);
  const supplied = req.headers.get("x-request-id");
  const requestId = supplied && /^[\w.:-]{1,128}$/.test(supplied) ? supplied : crypto.randomUUID();
  const headers = new Headers({
    "X-Request-Id": requestId,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });

  function problem(status: number, title: string) {
    headers.set("Content-Type", "application/problem+json");
    return Response.json({ type: "about:blank", title, status, detail: title,
      instance: pathname, requestId }, { status, headers });
  }

  const path = pathname.startsWith("/api/v1/") ? pathname.slice(8) : "";
  const allowed = routes.filter(([, pattern]) => pattern.test(path));
  if (!allowed.length) return problem(404, "Route inconnue");
  if (!allowed.some(([method]) => method === req.method)) {
    headers.set("Allow", allowed.map(([method]) => method).join(", "));
    return problem(405, "Méthode non autorisée");
  }
  if (!config.origin || !config.gateway) return problem(500, "Configuration web incomplète");
  if (req.method === "POST" && req.headers.get("origin") !== config.origin) {
    return problem(403, "Origine refusée");
  }

  const outgoing = new Headers({ "X-Request-Id": requestId });
  for (const key of ["accept", "content-type", "idempotency-key", "range", "if-range"]) {
    const value = req.headers.get(key);
    if (value) outgoing.set(key, value);
  }
  const token = readToken(req.headers.get("cookie") ?? "");
  if (token && pathname !== login && pathname !== signup) {
    outgoing.set("Authorization", "Bearer " + token);
  }

  const deadline = AbortSignal.timeout(timeoutFor(pathname));
  try {
    const target = new URL(pathname + search, config.gateway);
    if (!["http:", "https:"].includes(target.protocol)) return problem(500, "Passerelle invalide");
    const init: RequestInit & { duplex: "half" } = {
      method: req.method, headers: outgoing, body: req.body, duplex: "half",
      signal: AbortSignal.any([req.signal, deadline]), redirect: "manual", cache: "no-store",
    };
    const upstream = await fetch(target, init);
    const { status } = upstream;
    const mime = upstream.headers.get("content-type") ?? "";
    const mediaType = mime.split(";")[0].trim().toLowerCase();
    const invalid = () => problem(502, "Réponse de la passerelle invalide");
    if (status >= 300 && status < 400) {
      await upstream.body?.cancel();
      return invalid();
    }
    if (!upstream.ok) {
      if (mediaType !== "application/problem+json") {
        await upstream.body?.cancel();
        return problem(status, "Erreur de la passerelle");
      }
      const error = await publicJson(upstream, token);
      if (!error || error.status !== status) return invalid();
      headers.set("Content-Type", mime);
      const range = upstream.headers.get("content-range");
      if (range) headers.set("Content-Range", range);
      return Response.json(error, { status, headers });
    }

    // Ne jamais relayer le corps de connexion ni les cookies arbitraires du gateway.
    if (pathname === login || pathname === signup) {
      let value = readToken(upstream.headers.getSetCookie().map(c => c.split(";")[0]).join(";"));
      if (pathname === login && !value && mediaType === "application/json") {
        const body = await upstream.json();
        if (validToken(body?.accessToken)) {
          value = body.accessToken;
        }
      } else {
        await upstream.body?.cancel();
      }
      if (pathname === login) {
        if (status !== 200 || !value) return invalid();
        headers.set("Set-Cookie", session + "=" + value + "; Path=/; HttpOnly; Secure; SameSite=Lax");
      }
      return new Response(null, { status, headers });
    }

    const audio = path.startsWith("medias/") && mediaType.startsWith("audio/");
    if (!audio && mediaType !== "application/json") {
      await upstream.body?.cancel();
      return invalid();
    }
    const location = upstream.headers.get("location");
    if (location) {
      const next = new URL(location, target);
      if (next.origin !== target.origin || !next.pathname.startsWith("/api/v1/")) return invalid();
      headers.set("Location", next.pathname + next.search);
    }
    for (const key of ["content-type", "content-range", "accept-ranges", "etag"]) {
      const value = upstream.headers.get(key);
      if (value) headers.set(key, value);
    }
    if (audio) {
      const length = upstream.headers.get("content-length");
      if (length && !upstream.headers.has("content-encoding")) headers.set("Content-Length", length);
      return new Response(upstream.body, { status, headers });
    }
    return Response.json(await publicJson(upstream, token), { status, headers });
  } catch {
    return deadline.aborted ? problem(504, "Délai de la passerelle dépassé")
      : problem(502, "Passerelle indisponible");
  }
}
