import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { ApiError, apiRequest } from "../lib/api.ts";
import { authMessage, decideAuthGate, logout, safeNext, validateAuth } from "../lib/auth.ts";
import { handle } from "../lib/bff.ts";
import { POST } from "../app/api/session/deconnexion/route.ts";

const origin = "https://lecture.test";
const credentials = { email: "alice@example.org", password: " un exemple " };

test("inscription : champs requis, confirmation, nom facultatif et espaces", () => {
  const signup = fields => validateAuth("inscription", fields);
  const fields = { ...credentials, email: " alice@example.org ", confirmation: credentials.password };
  assert.deepEqual(signup(fields), { payload: credentials, errors: {} });
  assert.deepEqual(signup({ ...fields, displayName: "  " }).payload, credentials);
  assert.deepEqual(signup({ ...fields, displayName: " Zoé " }).payload, { ...credentials, displayName: "Zoé" });
  assert.ok(signup({ ...fields, confirmation: "autre" }).errors.confirmation);
  assert.ok(signup(credentials).errors.confirmation);
  assert.ok(signup({ ...fields, email: "invalide" }).errors.email);
  assert.ok(signup({ ...fields, password: "" }).errors.password);
  assert.ok(signup({ ...fields, password: "court" }).errors.password);
  assert.ok(signup({ ...fields, displayName: "a".repeat(101) }).errors.displayName);
});

test("connexion : seuls le courriel nettoyé et le mot de passe intact sont transmis", () => {
  assert.deepEqual(validateAuth("connexion", {
    ...credentials, email: " alice@example.org ", displayName: "Zoé",
  }), { payload: credentials, errors: {} });
  const { errors } = validateAuth("connexion", { email: "a@", password: "" });
  assert.ok(errors.email);
  assert.ok(errors.password);
});

test("les erreurs HTTP gardent le diagnostic et reçoivent un message adapté", async t => {
  for (const [status, expected] of [[400, /invalides/], [401, /incorrect/], [409, /déjà utilisée/],
    [502, /indisponible/], [504, /délai/]]) {
    const problem = { status, title: "Erreur", detail: "Détail", requestId: "r1", instance: "/api/test" };
    const mock = t.mock.method(globalThis, "fetch", async () => Response.json(problem, {
      status, headers: { "content-type": "application/problem+json; charset=utf-8" },
    }));
    await assert.rejects(apiRequest("/api/test"), error => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, status);
      assert.deepEqual(error.problem, problem);
      assert.equal(error.requestId, "r1");
      assert.match(authMessage(error), expected);
      return true;
    });
    mock.mock.restore();
  }
});

test("next reste un chemin interne même après normalisation", () => {
  for (const path of ["/", "/bibliotheque", "/demandes?page=2#suivi"]) assert.equal(safeNext(path), path);
  for (const path of [undefined, null, "", "livre", "//evil.test", "https://evil.test", "http:evil",
    "/\\evil", "/\nevil", "/%5cevil", "/%0Devil", "/%2Fevil", "/a/..//evil", "/%2e%2e//evil"]) {
    assert.equal(safeNext(path), "/espace");
  }
});

test("une panne réseau ou HTTP ne déclenche pas de redirection de session", async t => {
  const mock = t.mock.method(globalThis, "fetch", async () => { throw new TypeError("réseau"); });
  assert.equal((await decideAuthGate("/espace")).state, "error");
  mock.mock.mockImplementation(async () => new Response(null, { status: 502 }));
  const result = await decideAuthGate("/espace");
  assert.equal(result.state, "error");
  assert.equal(result.error.status, 502);
});

test("client et BFF : inscription, doublon, refus, session et profil sans jeton", async t => {
  const calls = [];
  const token = "opaque.test.session";
  const server = createServer(async (req, res) => {
    req.setEncoding("utf8");
    let body = "";
    for await (const chunk of req) body += chunk;
    calls.push({ path: req.url, body, type: req.headers["content-type"] });
    const send = (status, data) => {
      res.writeHead(status, { "Content-Type": status >= 400 ? "application/problem+json" : "application/json" });
      res.end(JSON.stringify(data));
    };
    if (req.url.endsWith("/inscription")) {
      if (calls.length === 1) return send(201, { accessToken: token });
      return send(409, { status: 409 });
    }
    if (req.url.endsWith("/connexion") && JSON.parse(body).password === credentials.password) {
      return send(200, { accessToken: token });
    }
    if (req.url.endsWith("/moi") && req.headers.authorization === "Bearer " + token) {
      return send(200, { email: credentials.email, jwt: token });
    }
    send(401, { status: 401, token });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
  const gateway = "http://127.0.0.1:" + server.address().port;
  const nativeFetch = globalThis.fetch;
  let cookie = "";
  let response;
  t.mock.method(globalThis, "fetch", async (path, init) => {
    if (path instanceof URL) return nativeFetch(path, init);
    const headers = new Headers(init.headers);
    headers.set("origin", origin);
    headers.set("cookie", cookie);
    response = await handle(new Request(origin + path, { ...init, headers }), { gateway, origin });
    return response;
  });
  const post = (mode, body) => apiRequest("/api/v1/auth/" + mode, {
    method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json; charset=utf-8" },
  });
  const account = { ...credentials, displayName: "Zoé" };
  assert.equal(await post("inscription", account), undefined);
  assert.equal(response.status, 201);
  assert.equal(response.body, null);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.deepEqual(JSON.parse(calls[0].body), account);
  assert.match(calls[0].type, /utf-8/);
  await assert.rejects(post("inscription", account), { status: 409 });
  await assert.rejects(post("connexion", { ...credentials, password: "faux" }), { status: 401 });
  assert.equal(response.headers.get("set-cookie"), null);
  assert.deepEqual(await decideAuthGate("/demandes?page=2"), {
    state: "expired", href: "/connexion?next=%2Fdemandes%3Fpage%3D2",
  });
  assert.equal(await post("connexion", credentials), undefined);
  assert.equal(response.status, 200);
  assert.equal(response.body, null);
  const session = response.headers.get("set-cookie");
  assert.equal(session, "__Host-mozart=" + token + "; Path=/; HttpOnly; Secure; SameSite=Lax");
  cookie = session.split(";")[0];
  assert.deepEqual(await decideAuthGate("/espace"), { state: "active", profile: { email: credentials.email } });
  assert.equal(response.status, 200);
});

test("déconnexion : origine exacte obligatoire, cookie expiré et réponse vide", async t => {
  const previous = process.env.WEB_ORIGIN;
  t.after(() => {
    if (previous === undefined) delete process.env.WEB_ORIGIN;
    else process.env.WEB_ORIGIN = previous;
  });
  process.env.WEB_ORIGIN = origin;
  const path = "/api/session/deconnexion";
  for (const headers of [{}, { origin: origin + ".evil" }]) {
    const res = POST(new Request(origin + path, { method: "POST", headers }));
    assert.equal(res.status, 403);
    assert.equal(res.headers.get("content-type"), "application/problem+json");
    assert.equal(res.headers.get("set-cookie"), null);
    assert.equal((await res.json()).requestId, res.headers.get("x-request-id"));
  }
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, path);
    assert.equal(init.method, "POST");
    const res = POST(new Request(origin + url, { ...init, headers: { origin, "x-request-id": "r2" } }));
    assert.equal(res.status, 204);
    assert.equal(res.headers.get("set-cookie"), "__Host-mozart=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax");
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("x-request-id"), "r2");
    return res;
  });
  assert.equal(await logout(), undefined);
});
