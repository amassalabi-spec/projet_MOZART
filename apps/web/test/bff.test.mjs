import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { handle, timeoutFor } from "../lib/bff.ts";

const origin = "https://lecture.test";
const config = { origin };
const calls = [];
let reply;
const server = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  calls.push({ url: req.url, headers: req.headers, body });
  res.setHeader("Content-Type", "application/json");
  reply(res);
});
before(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  config.gateway = "http://127.0.0.1:" + server.address().port;
});
after(() => {
  server.close();
  server.closeAllConnections();
});

function call(path, headers = {}, body) {
  return handle(new Request(origin + "/api/v1/" + path, {
    method: body === undefined ? "GET" : "POST", body, headers: { origin, ...headers },
  }), config);
}

test("connexion puis profil : seul le cookie de session est utilisé", async () => {
  reply = res => res.end('{"accessToken":"abc.def.ghi","refreshToken":"secret"}');
  const result = await call("auth/connexion", {}, "{}");
  assert.equal(result.status, 200);
  assert.equal(await result.text(), "");
  assert.equal(result.headers.get("set-cookie"), "__Host-mozart=abc.def.ghi; Path=/; HttpOnly; Secure; SameSite=Lax");
  reply = res => res.end("{}");
  await call("auth/moi", { cookie: "other=1; __Host-mozart=abc.def.ghi",
    authorization: "Bearer fake", "x-utilisateur-id": "fake" });
  const { headers } = calls.at(-1);
  assert.equal(headers.authorization, "Bearer abc.def.ghi");
  assert.equal(headers.cookie, undefined);
  assert.equal(headers["x-utilisateur-id"], undefined);
});

test("cookie de la passerelle réémis avec les attributs locaux", async () => {
  reply = res => {
    res.setHeader("Set-Cookie", ["other=secret", "__Host-mozart=opaque; Path=/; Secure"]);
    res.end();
  };
  const result = await call("auth/connexion", {}, "{}");
  assert.deepEqual(result.headers.getSetCookie(), ["__Host-mozart=opaque; Path=/; HttpOnly; Secure; SameSite=Lax"]);
});

test("erreur de connexion : Problem Details et identifiant conservés, aucune session", async () => {
  const error = { title: "Refus", status: 401, type: "about:blank", instance: "/api/v1/auth/connexion",
    detail: "Identifiants invalides", requestId: "r-42" };
  reply = res => {
    res.writeHead(401, { "Content-Type": "application/problem+json", "Set-Cookie": "bad=secret" });
    res.end(JSON.stringify(error));
  };
  const result = await call("auth/connexion", { "x-request-id": "r-42" }, "{}");
  assert.equal(result.status, 401);
  assert.deepEqual(await result.json(), error);
  assert.equal(result.headers.get("set-cookie"), null);
  assert.equal(result.headers.get("content-type"), "application/problem+json");
  assert.equal(result.headers.get("x-request-id"), "r-42");
  assert.equal(calls.at(-1).headers["x-request-id"], "r-42");
});

test("blocage local des routes privées, méthodes et origines non autorisées", async () => {
  const count = calls.length;
  assert.equal((await call("internal/books")).status, 404);
  assert.equal((await call("livres/a%2Fb")).status, 404);
  assert.equal((await call("auth/connexion")).status, 405);
  assert.equal((await call("requetes", { origin: "https://autre.test" }, "{}")).status, 403);
  assert.equal(calls.length, count);
});

test("recherche publique et génération du X-Request-Id", async () => {
  reply = res => res.end("[]");
  const result = await call("livres?q=Hugo&page=2", { authorization: "Bearer fake" });
  assert.equal(calls.at(-1).url, "/api/v1/livres?q=Hugo&page=2");
  assert.equal(calls.at(-1).headers.authorization, undefined);
  assert.ok(result.headers.get("x-request-id"));
  assert.equal(result.headers.get("x-request-id"), calls.at(-1).headers["x-request-id"]);
  assert.deepEqual(await result.json(), []);
});

test("import : corps, idempotence, réponse 202 et Location locale", async () => {
  reply = res => {
    res.writeHead(202, { Location: config.gateway + "/api/v1/imports/123" });
    res.end("{}");
  };
  const result = await call("bibliotheque/imports", { "idempotency-key": "abc" }, "école");
  assert.equal(result.status, 202);
  assert.equal(result.headers.get("location"), "/api/v1/imports/123");
  assert.equal(calls.at(-1).body, "école");
  assert.equal(calls.at(-1).headers["idempotency-key"], "abc");
  assert.equal(timeoutFor("/api/v1/bibliotheque/imports"), 10000);
});

test("audio partiel transmis en flux", async () => {
  reply = res => {
    res.writeHead(206, { "Content-Type": "audio/mpeg", "Content-Range": "bytes 0-2/10" });
    res.end("abc");
  };
  const result = await call("medias/123", { range: "bytes=0-2" });
  assert.equal(result.status, 206);
  assert.equal(result.headers.get("content-range"), "bytes 0-2/10");
  assert.equal(calls.at(-1).headers.range, "bytes=0-2");
  assert.equal(await result.text(), "abc");
});

test("aucune redirection vers un autre service", async () => {
  reply = res => {
    res.writeHead(302, { Location: config.gateway + "/internal" });
    res.end();
  };
  const count = calls.length;
  assert.equal((await call("livres")).status, 502);
  assert.equal(calls.length, count + 1);
});

test("le profil et les erreurs ne divulguent pas les jetons", async () => {
  const headers = { cookie: "__Host-mozart=opaque-secret" };
  reply = res => res.end('{"user":{"id":1,"access_token":"abc"},"token":"def"}');
  assert.deepEqual(await (await call("auth/moi", headers)).json(), { user: { id: 1 } });
  reply = res => {
    res.writeHead(401, { "Content-Type": "application/problem+json" });
    res.end('{"status":401,"detail":"Bearer opaque-secret","refreshToken":"secret"}');
  };
  assert.deepEqual(await (await call("auth/moi", headers)).json(), { status: 401, detail: "[masqué]" });
});

test("connexion sans jeton valide : aucune session", async () => {
  reply = res => res.end('{"accessToken":"bad;cookie"}');
  const result = await call("auth/connexion", {}, "{}");
  assert.equal(result.status, 502);
  assert.equal(result.headers.get("set-cookie"), null);
});

test("toutes les routes publiques du contrat sont joignables via le BFF", async () => {
  const doc = await readFile(new URL("../../../docs/contracts/api.md", import.meta.url), "utf8");
  const routes = [...doc.matchAll(/\| `(GET|POST) \/api\/v1\/([^`]+)`/g)];
  assert.equal(routes.length, 18, "Vérifier la liste des routes en cas de modification du contrat");
  reply = res => res.end("{}");
  for (const [, method, template] of routes) {
    const path = template.replace(/\{\w+\}/g, "123");
    const count = calls.length;
    await call(path, {}, method === "POST" ? "{}" : undefined);
    assert.equal(calls.length, count + 1, template);
    assert.equal(calls.at(-1).url, "/api/v1/" + path);
  }
});

test("expiration de la passerelle après trois secondes", async () => {
  reply = () => {};
  assert.equal(timeoutFor("/api/v1/livres"), 3000);
  const result = await call("livres");
  assert.equal(result.status, 504);
  assert.equal((await result.json()).requestId, result.headers.get("x-request-id"));
});
