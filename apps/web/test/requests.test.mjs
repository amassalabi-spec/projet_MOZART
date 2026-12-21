import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ApiError, apiRequest } from "../lib/api.ts";
import { handle } from "../lib/bff.ts";
import { audioSource, buildPayload, mergeRequest, normalizeHistory, normalizeRequest,
  prepareIntent, requestError, submitRequest, summaryText, trackingId } from "../lib/requests.ts";

const payload = buildPayload("b1", 2, ["summary", "audio"], "fr", "medium");
const view = { requestId: "r1", ...payload, status: "pending", createdAt: "2026-12-12T10:00:00Z",
  updatedAt: "2026-12-12T10:00:00Z", outputs: payload.outputs.map(type => ({ type, status: "pending" })) };

function gateway(t, respond) {
  const origin = "https://web.test";
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url instanceof URL) return respond(url.pathname, init);
    const headers = new Headers(init.headers);
    headers.set("origin", origin);
    headers.set("cookie", "__Host-mozart=session-test");
    return handle(new Request(origin + url, { ...init, headers }), { origin, gateway: "https://gateway.test" });
  });
}

function problem(status, headers = {}) {
  return Response.json({ status, detail: "Détail privé" },
    { status, headers: { "Content-Type": "application/problem+json", ...headers } });
}

test("payload canonique, clé UUID v4 conservée sur reprise et renouvelée après modification", () => {
  assert.deepEqual(payload, { bookId: "b1", chapterNumber: 2, outputs: ["audio", "summary"],
    options: { language: "fr", summaryLength: "medium" } });
  const intent = prepareIntent(payload);
  assert.match(intent.key, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  assert.equal(prepareIntent(buildPayload("b1", 2, ["audio", "summary"], "fr", "medium"), intent), intent);
  for (const changed of [buildPayload("b1", 2, ["audio"], "fr", "medium"),
    buildPayload("b1", 2, payload.outputs, "en", "medium"), buildPayload("b1", 2, payload.outputs, "fr", "long")]) {
    assert.notEqual(prepareIntent(changed, intent).key, intent.key);
  }
  for (const args of [["b", 0, ["audio"], "fr", "short"], ["b", 1, [], "fr", "long"],
    ["../", 1, ["summary"], "fr", "short"], ["b", 1, ["audio"], "xx", "short"],
    ["b", 1, ["summary"], "en", "huge"], ["b", 2, ["other"], "fr", "long"]]) {
    assert.throws(() => buildPayload(...args), { status: 400 });
  }
});

test("BFF POST 202, Location, clé et corps identiques sur reprise puis conflit 409", async t => {
  const calls = [];
  gateway(t, async (path, init) => {
    calls.push([path, init.method, init.headers.get("idempotency-key"), await new Response(init.body).json()]);
    return calls.length > 2 ? problem(409) : Response.json({ requestId: "r1" },
      { status: 202, headers: { Location: "/api/v1/requetes/r1" } });
  });
  const intent = prepareIntent(payload);
  assert.equal(await submitRequest(intent), "r1");
  assert.equal(await submitRequest(intent), "r1");
  assert.deepEqual(calls[0], ["/api/v1/requetes", "POST", intent.key, payload]);
  assert.deepEqual(calls[0], calls[1]);
  await assert.rejects(submitRequest({ ...intent, body: JSON.stringify({ ...payload, chapterNumber: 3 }) }), { status: 409 });
  assert.equal(trackingId(null, view), "r1");
  assert.equal(trackingId("/api/v1/requetes/r1", {}), "r1");
  assert.throws(() => trackingId("/api/v1/requetes/r2", view), { status: 502 });
});

test("les références du suivi et du média restent sur les routes locales attendues", () => {
  for (const id of ["..", "a/b", "a?b", "a#b", "%2F", "a\\b", "", "a\n"]) {
    assert.throws(() => trackingId("/api/v1/requetes/" + id, {}));
    assert.throws(() => audioSource({ mediaId: id }));
    assert.throws(() => audioSource({ mediaUrl: "/api/v1/medias/" + id }));
  }
  for (const url of ["https://evil.test/api/v1/medias/a", "//evil.test/a", "/api/v1/auth/moi"]) {
    assert.throws(() => audioSource({ mediaUrl: url, mediaId: "a" }));
    assert.throws(() => trackingId(url, view));
  }
  assert.throws(() => audioSource({ mediaUrl: "/api/v1/medias/a", mediaId: "b" }));
  assert.equal(audioSource({ mediaId: "a" }), "/api/v1/medias/a");
  assert.throws(() => normalizeRequest(view, "r2"));
  assert.throws(() => normalizeRequest({ ...view, status: "unknown" }));
  assert.throws(() => summaryText({ text: " " }));
});

test("aucun recul de la demande ni des tâches, même réordonnées ou absentes", () => {
  const pending = normalizeRequest(view);
  const active = normalizeRequest({ ...view, status: "in_progress", outputs: [
    { type: "summary", status: "completed", resultId: "s1" }, { type: "audio", status: "in_progress" }] });
  const progress = mergeRequest(pending, active);
  assert.deepEqual(progress.outputs, active.outputs.toReversed());
  assert.equal(progress.status, "in_progress");
  assert.deepEqual(mergeRequest(progress, pending), progress);
  for (const status of ["completed", "partial", "failed"]) {
    const final = normalizeRequest({ ...view, status, outputs: view.outputs.map(({ type }) =>
      status === "failed" || (status === "partial" && type === "audio")
        ? { type, status: "failed", errorCode: "ERROR" } : { type, status: "completed", resultId: type }) });
    const result = mergeRequest(status === "failed" ? pending : active, final);
    assert.equal(result.status, status);
    assert.deepEqual(mergeRequest(result, pending), result);
    assert.deepEqual(mergeRequest(result, { ...active, outputs: active.outputs.slice(0, 1) }), result);
    if (status === "partial") assert.equal(result.outputs.find(o => o.type === "audio").errorCode, "ERROR");
  }
});

test("BFF 404 neutre pour suivi, résultat et média d’un autre compte", async t => {
  const tokens = [];
  gateway(t, (_, init) => { tokens.push(init.headers.get("authorization")); return problem(404); });
  for (const route of ["requetes/r1", "resultats/s1", "medias/m1"]) {
    await assert.rejects(apiRequest("/api/v1/" + route), error => {
      assert.equal(error.status, 404);
      const info = requestError(error, "/demandes/r1");
      assert.equal(info.message, "Demande introuvable");
      assert.equal(info.detail, "");
      return true;
    });
  }
  assert.deepEqual(tokens, Array(3).fill("Bearer session-test"));
});

test("BFF résumé, métadonnées, WAV partiel 206 et plage invalide 416", async t => {
  gateway(t, (path, { headers }) => {
    if (path === "/api/v1/resultats/s1") return Response.json({ text: "Un résumé." });
    if (path === "/api/v1/resultats/a1") return Response.json({ mediaUrl: "/api/v1/medias/m1" });
    if (path !== "/api/v1/medias/m1") return problem(404);
    if (headers.get("range") !== "bytes=0-3") return problem(416, { "content-range": "bytes */80" });
    return new Response("RIFF", { status: 206, headers: { "content-type": "audio/wav",
      "content-range": "bytes 0-3/80", "accept-ranges": "bytes", "content-length": "4", etag: '"v1"' } });
  });
  assert.equal(summaryText(await apiRequest("/api/v1/resultats/s1")), "Un résumé.");
  const src = audioSource(await apiRequest("/api/v1/resultats/a1"));
  const audio = await fetch(src, { headers: { Range: "bytes=0-3" } });
  assert.equal(audio.status, 206);
  for (const [key, value] of Object.entries({ "content-type": "audio/wav", "content-range": "bytes 0-3/80",
    "accept-ranges": "bytes", "content-length": "4", etag: '"v1"' })) assert.equal(audio.headers.get(key), value);
  assert.equal(await audio.text(), "RIFF");
  const invalid = await fetch(src, { headers: { Range: "bytes=100-" } });
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get("content-range"), "bytes */80");
});

test("BFF historique personnel vide, tableau puis enveloppe items", async t => {
  const list = [[], [view], { items: [view] }];
  gateway(t, (path, init) => path === "/api/v1/requetes" && init.method === "GET"
    ? Response.json(list.shift()) : problem(404));
  const history = async () => normalizeHistory(await apiRequest("/api/v1/requetes"));
  assert.deepEqual(await history(), []);
  assert.deepEqual(await history(), [normalizeRequest(view)]);
  assert.deepEqual(await history(), [normalizeRequest(view)]);
});

test("messages distincts et reprise après connexion", () => {
  const path = "/livres/b1/chapitres/1?source=bibliotheque";
  assert.equal(requestError(new ApiError(401), path).login, "/connexion?next=" + encodeURIComponent(path));
  const messages = [400, 401, 404, 409, 416, 502, 504].map(code => requestError(new ApiError(code), path).message);
  assert.equal(new Set(messages).size, 7);
});

test("clavier et 360 px : focus visible, contrôles natifs et largeur fluide sans masquage", async () => {
  const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");
  const css = await read("app/style.css");
  assert.match(css, /:focus-visible\s*\{[^}]*outline: 3px solid/);
  assert.match(css, /audio\s*\{[^}]*width: 100%;[^}]*max-width: 100%/);
  assert.match(css, /\.request-panel fieldset\s*\{[^}]*min-width: 0/);
  assert.match(css, /overflow-wrap: anywhere/);
  assert.doesNotMatch(css, /overflow-x:\s*(hidden|clip)/);
  const form = await read("components/RequestForm.tsx");
  assert.match(form, /<summary>/);
  assert.match(form, /<label><input type="checkbox"/);
  for (const file of ["app/demandes/page.tsx", "app/demandes/[requestId]/page.tsx"]) {
    const source = await read(file);
    assert.match(source, /<RequireAuth>/);
    assert.match(source, /<a href=/);
    assert.doesNotMatch(source, /tabIndex=\{[1-9]/);
  }
  assert.match(await read("app/demandes/[requestId]/page.tsx"), /<audio controls preload="metadata"/);
});
