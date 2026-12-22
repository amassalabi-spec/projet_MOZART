// Exécuter sur une instance de test. Crée deux comptes et des données fictives.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";

const origin = process.env.WEB_ORIGIN || "http://localhost:3000";
const base = new URL(origin);
if (base.hostname === "localhost") base.hostname = "127.0.0.1";
const api = "/api/v1";
const owner = await account();
const other = await account();
await call(api + "/auth/moi", 401);
console.log("Inscription, conflit, connexion et profil OK");

const file = new FormData();
file.set("file", new Blob(["Chapitre 1\nLa pluie tombe sur la ville. Le ciel se dégage. Un oiseau chante.\n\nChapitre 2\nLe soleil revient."]),
  "lecture-" + randomUUID() + ".txt");
const upload = await call(api + "/bibliotheque/imports", 202, owner, { body: file, key: randomUUID() });
const imported = await track(upload, "imports", owner);
const bookId = imported.bookId;
const chapter = api + "/livres/" + bookId + "/chapitres/1";
assert.equal((await get(api + "/bibliotheque", owner))[0].bookId, bookId);
assert.match((await get(chapter, owner)).text, /pluie/);
await call(api + "/livres/" + bookId, 404);
for (const path of [upload.location, api + "/bibliotheque/" + bookId, chapter]) await call(path, 404, other);
console.log("Import privé et isolation OK");

const key = randomUUID();
const body = { bookId, chapterNumber: 1, outputs: ["summary", "audio"], options: { language: "fr", summaryLength: "short" } };
const requests = api + "/requetes";
await call(requests, 404, other, { key, body });
await call(requests, 400, owner, { key, body: { ...body, options: { text: "hors contrat" } } });
await call(requests, 400, owner, { key, body: { ...body, outputs: ["flashcards"] } });
const [first, second] = await Promise.all([1, 2].map(() => call(requests, 202, owner, { body, key })));
assert.equal(first.location, second.location);
await call(requests, 409, owner, { body: { ...body, outputs: ["summary"] }, key });
const completed = await track(first, "requetes", owner);
await call(first.location, 404, other);
assert.equal((await get(requests, owner)).length, 1);
assert.equal((await get(requests, other)).length, 0);
async function result(type) {
  const id = completed.outputs.find(t => t.type === type)?.resultId;
  assert.ok(id, type);
  const path = api + "/resultats/" + id;
  await call(path, 404, other);
  return get(path, owner);
}
assert.match((await result("summary")).text, /pluie/);
const { mediaUrl } = await result("audio");
assert.match(mediaUrl, /^\/api\/v1\/medias\/[\w-]+$/);
await call(mediaUrl, 404, other);
const part = await call(mediaUrl, 206, owner, { range: "bytes=0-43" });
assert.match(part.headers.get("content-type"), /^audio\/wav/);
assert.equal(part.data.length, 44);
assert.equal(part.data.toString("ascii", 0, 4), "RIFF");
assert.equal(part.data.toString("ascii", 8, 12), "WAVE");
const size = part.data.readUInt32LE(4) + 8;
assert.equal(part.headers.get("content-range"), "bytes 0-43/" + size);
assert.equal(part.data.readUInt32LE(40), size - 44);
assert.ok(size > 44100);
await call(mediaUrl, 416, owner, { range: "bytes=" + size + "-" });
console.log("Idempotence, résumé, lecture WAV, plages 206/416 et accès croisés OK");

const sources = await get(api + "/sources/oeuvres?sourceId=atelier");
assert.ok(sources.items.some(w => w.sourceWorkId === "jardin"));
await call(api + "/sources/atelier/oeuvres/absente/imports", 404, owner, { key: randomUUID() });
const lookup = async () => (await get(api + "/livres?q=horloges&langue=fr")).items.find(w => w.sourceWorkId === "jardin");
let book = await lookup();
if (!book) {
  const accepted = await call(api + "/sources/atelier/oeuvres/jardin/imports", 202, owner, { key: randomUUID() });
  const published = await track(accepted, "imports", owner);
  for (let i = 0; i < 60 && !book; i++) {
    await pause(500);
    book = await lookup();
  }
  assert.equal(book?.bookId, published.bookId);
}
assert.equal(book.title, "Les horloges du jardin");
assert.ok(book.attribution && book.licenseId);
const publicBook = api + "/livres/" + book.bookId;
assert.equal((await get(publicBook)).title, book.title);
assert.match((await get(publicBook + "/chapitres/1")).text, /Lina/);
async function sharedAudio(session) {
  const accepted = await call(requests, 202, session, {
    key: randomUUID(),
    body: { bookId: book.bookId, chapterNumber: 1, outputs: ["audio"], options: { language: "fr" } },
  });
  const request = await track(accepted, "requetes", session);
  const path = api + "/resultats/" + request.outputs[0].resultId;
  return { path, location: accepted.location, audio: await get(path, session) };
}
const a = await sharedAudio(owner);
await call(a.audio.mediaUrl, 404, other);
const b = await sharedAudio(other);
assert.notEqual(a.path, b.path);
assert.notEqual(a.location, b.location);
assert.equal(a.audio.mediaId, b.audio.mediaId);
assert.equal(b.audio.artifactId, undefined);
await call(a.path, 404, other);
await call(b.path, 404, owner);
await call(a.location, 404, other);
await call(b.audio.mediaUrl, 206, other, { range: "bytes=0-43" });
console.log("Réutilisation du média autorisé et références de résultats privées OK");
const logout = await call("/api/session/deconnexion", 204, owner, { method: "POST" });
assert.ok(logout.headers.getSetCookie().some(c => c.startsWith("__Host-mozart=;") && c.includes("Max-Age=0")));
console.log("Admissibilité, projection publique, chapitre anonyme et déconnexion OK");

async function call(path, expected, cookie, { body, key, range, method } = {}) {
  const id = randomUUID();
  const headers = new Headers({ origin, "x-request-id": id });
  if (cookie) headers.set("Cookie", cookie);
  if (range) headers.set("Range", range);
  if (key) headers.set("Idempotency-Key", key);
  if (body && !(body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(body);
  }
  const response = await fetch(new URL(path, base), {
    method: method ?? (body || key ? "POST" : "GET"), headers, body,
    redirect: "error", signal: AbortSignal.timeout(15000),
  });
  assert.equal(response.status, expected, path + " HTTP " + response.status + " au lieu de " + expected + " (id " + id + ")");
  assert.equal(response.headers.get("x-request-id"), id);
  const type = response.headers.get("content-type") ?? "";
  if (expected >= 400) assert.match(type, /^application\/problem\+json/);
  const data = type.includes("json") ? await response.json() : Buffer.from(await response.arrayBuffer());
  if (expected >= 400) assert.equal(data.status, expected);
  return { headers: response.headers, location: response.headers.get("location"), data };
}

async function get(path, cookie) {
  return (await call(path, 200, cookie)).data;
}

async function account() {
  const body = { email: randomUUID() + "@example.org", password: randomUUID() };
  await call(api + "/auth/inscription", 201, null, { body });
  await call(api + "/auth/inscription", 409, null, { body });
  await call(api + "/auth/connexion", 401, null, { body: { ...body, password: randomUUID() } });
  const login = await call(api + "/auth/connexion", 200, null, { body });
  const cookie = login.headers.getSetCookie().find(c => c.startsWith("__Host-mozart="));
  assert.ok(cookie && cookie.includes("HttpOnly") && cookie.includes("Secure") && cookie.includes("SameSite=Lax"));
  const session = cookie.split(";")[0];
  assert.equal((await get(api + "/auth/moi", session)).email, body.email);
  return session;
}

async function track(accepted, resource, cookie) {
  const id = resource === "imports" ? accepted.data.importId : accepted.data.requestId;
  assert.ok(id);
  assert.equal(accepted.location, api + "/" + resource + "/" + id);
  for (let i = 0; i < 120; i++) {
    const current = await get(accepted.location, cookie);
    if (current.status === "completed") return current;
    const codes = current.outputs?.map(t => t.errorCode).filter(Boolean).join(", ");
    assert.ok(["pending", resource === "imports" ? "processing" : "in_progress"].includes(current.status),
      accepted.location + " " + current.status + " " + (codes ?? ""));
    await pause(500);
  }
  assert.fail("Délai dépassé pour " + accepted.location);
}
