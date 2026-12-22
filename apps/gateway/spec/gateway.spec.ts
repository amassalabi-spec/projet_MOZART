import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { createApp } from "../src/main";
import { routeFor } from "../src/routes";

test("les chapitres priment sur les fiches, les routes internes sont exclues", () => {
  assert.equal(routeFor("GET", "/api/v1/livres/a/chapitres/2")?.target, "contenu");
  assert.equal(routeFor("GET", "/api/v1/livres/a")?.target, "catalogue");
  assert.equal(routeFor("GET", "/api/v1/sources/oeuvres")?.target, "catalogue");
  assert.equal(routeFor("POST", "/api/v1/sources/a/oeuvres/b/imports")?.access, "private");
  for (const path of ["/internal/books", "/api/v1/internal/foo", "/.well-known/jwks.json", "/api/v1/auth/connexion"]) {
    assert.equal(routeFor("GET", path), undefined);
  }
});

test("HTTP, vérification JWKS, identité, corrélation, Range et erreurs amont", async t => {
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const id = randomUUID();
  let jwksCalls = 0;
  let calls = 0;
  const server = createServer(async (req, res) => {
    if (req.url === "/.well-known/jwks.json") {
      jwksCalls++;
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ keys: [{ ...pair.publicKey.export({ format: "jwk" }), kid: "test" }] }));
    }
    calls++;
    if (req.url === "/api/v1/livres/timeout") return;
    if (req.url === "/api/v1/livres/error") return req.socket.destroy();
    if (req.url === "/api/v1/medias/a") {
      res.writeHead(req.headers.range === "bytes=0-2" ? 206 : 400, {
        "Content-Type": "audio/wav", "Content-Range": "bytes 0-2/7", "Accept-Ranges": "bytes",
      });
      return res.end("abc");
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ headers: req.headers, url: req.url, body: Buffer.concat(chunks).toString() }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const origin = "http://127.0.0.1:" + addr.port;
  for (const name of ["AUTH", "CONTENT", "CATALOG", "REQUESTS"]) process.env[name + "_INTERNAL_URL"] = origin;
  process.env.GATEWAY_SERVICE_TOKEN = randomUUID();
  process.env.LIMITE_REQUETES_PAR_MINUTE = "50";

  const app = await createApp();
  await app.listen(0, "127.0.0.1");
  t.after(() => app.close());
  const url = await app.getUrl();
  const token = (aud = "mozart", exp = "1h") => new SignJWT({ role: "utilisateur" })
    .setProtectedHeader({ alg: "RS256", kid: "test" }).setIssuer("mozart-auth")
    .setSubject(id).setAudience(aud).setExpirationTime(exp).sign(pair.privateKey);
  const headers = {
    "x-utilisateur-id": "client", "x-utilisateur-role": "admin", "x-utilisateur-nom": "fake",
    "x-service-token": "client", "x-user-id": "client", "x-request-id": randomUUID(),
  };
  for (const path of ["/internal/books", "/.well-known/jwks.json", "/api/v1/internal/books"]) {
    assert.equal((await fetch(url + path)).status, 404);
  }
  for (const bearer of ["", "invalid", await token("other"), await token("mozart", "-1h")]) {
    const denied = await fetch(url + "/api/v1/requetes",
      { headers: { ...headers, ...(bearer ? { authorization: "Bearer " + bearer } : {}) } });
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get("x-request-id"), headers["x-request-id"]);
    assert.match(denied.headers.get("content-type")!, /problem\+json/);
  }
  assert.equal(calls, 0);
  const pub = await fetch(url + "/api/v1/livres?q=test", { headers });
  const data = await pub.json();
  assert.equal(data.url, "/api/v1/livres?q=test");
  assert.equal(data.headers["x-user-id"], undefined);
  assert.equal(data.headers["x-utilisateur-nom"], undefined);
  assert.equal(data.headers["x-request-id"], headers["x-request-id"]);
  const verified = { ...headers, authorization: "Bearer " + await token() };
  const form = new FormData();
  form.set("file", new Blob(["Chapitre 1"]), "livre.txt");
  const upload = await fetch(url + "/api/v1/bibliotheque/imports", { headers: verified, method: "POST", body: form });
  const received = await upload.json();
  assert.match(received.body, /Chapitre 1/);
  assert.equal(received.headers["x-user-id"], id);
  assert.equal(received.headers["x-utilisateur-role"], "utilisateur");
  assert.equal(received.headers["x-service-token"], process.env.GATEWAY_SERVICE_TOKEN);
  assert.equal(received.headers.authorization, undefined);
  const media = await fetch(url + "/api/v1/medias/a", { headers: { ...verified, range: "bytes=0-2" } });
  assert.equal(media.status, 206);
  assert.equal(media.headers.get("content-range"), "bytes 0-2/7");
  assert.equal(await media.text(), "abc");
  assert.equal(jwksCalls, 1);
  assert.equal((await fetch(url + "/api/v1/livres/error")).status, 502);
  assert.equal((await fetch(url + "/api/v1/livres/timeout")).status, 504);
});

test("limite de débit et identifiant généré", async t => {
  process.env.LIMITE_REQUETES_PAR_MINUTE = "1";
  process.env.GATEWAY_SERVICE_TOKEN = randomUUID();
  const app = await createApp();
  await app.listen(0, "127.0.0.1");
  t.after(() => app.close());
  const path = await app.getUrl() + "/api/v1/requetes";
  assert.equal((await fetch(path)).status, 401);
  const r = await fetch(path);
  assert.equal(r.status, 429);
  assert.equal((await r.json()).requestId, r.headers.get("x-request-id"));
});
