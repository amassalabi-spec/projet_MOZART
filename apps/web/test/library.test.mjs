import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ApiError, apiRequest, apiRequestWithMeta } from "../lib/api.ts";
import { handle } from "../lib/bff.ts";
import { advance, libraryError, normalizeWork, privateBooks, sourceImport, sourcePage,
  sourceQuery, sourceUrls, submitImport, trackingPath, validateFile } from "../lib/library.ts";

const query = sourceQuery(new URLSearchParams("q=Hugo+%26+Co&sourceId=libre&page=2&taille=10"));
const work = { sourceId: "libre", sourceWorkId: "w1", title: "Poèmes", license: "CC0", attribution: "Hugo" };
const book = { bookId: "b1", title: "Notes", chapterCount: 2, contentVersion: "v1", createdAt: "2026-12-10T00:00:00Z" };
const file = new File(["été"], "notes.txt");

test("sources retournées, provenance, licence et pagination synchronisées", () => {
  const { href, api } = sourceUrls(query);
  assert.equal(api, "/api/v1/sources/oeuvres?q=Hugo+%26+Co&sourceId=libre&page=2&taille=10");
  assert.deepEqual(sourceQuery(new URL(href, "https://web.test").searchParams), query);
  const page = sourcePage({ items: [work, null, { ...work, license: "" }, { ...work, eligible: false }],
    sources: ["autre", "//evil"], total: 21 }, query);
  assert.deepEqual([...page.sources.keys()], ["libre", "autre"]);
  assert.deepEqual(page.works.map(w => w.attribution), ["Hugo"]);
  assert.equal(page.previous, href.replace("page=2", "page=1"));
  assert.equal(page.next, href.replace("page=2", "page=3"));
  assert.equal(sourcePage([], query).next, null);
  assert.deepEqual(privateBooks([null, book, { ...book, visibility: "public" }]), [book]);
  assert.deepEqual(privateBooks({ items: [book] }), [book]);
  assert.throws(() => privateBooks({}), { status: 502 });
});

test("identifiants opaques uniquement, suivi limité à la route publique d’import", () => {
  for (const id of ["https://evil", "http://evil", "//evil", "/", "..", "a/b", "%2F", "a\\b", "?q", "a#b"]) {
    assert.throws(() => sourceQuery(new URLSearchParams({ sourceId: id })), { status: 400 });
    assert.throws(() => sourceImport(id, "ok"), { status: 400 });
    assert.throws(() => sourceImport("ok", id), { status: 400 });
    assert.equal(normalizeWork({ ...work, sourceWorkId: id }), null);
    assert.throws(() => trackingPath(null, id), { status: 502 });
  }
  for (const location of ["https://evil/api/v1/imports/i", "/internal/i", "/api/v1/imports/i?q", "/api/v1/imports/../i"]) {
    assert.throws(() => trackingPath(location, "i"), { status: 502 });
  }
  assert.equal(trackingPath(null, "i"), "/api/v1/imports/i");
  assert.throws(() => trackingPath("/api/v1/imports/i", "other"), { status: 502 });
});

test("texte UTF-8 strict, taille et extension avant tout envoi", async () => {
  const max = 10 * 1024 * 1024;
  await validateFile(file);
  await validateFile(new File([new Uint8Array(max)], "livre.TXT"));
  for (const [data, name, status] of [["", "x.txt", 400], ["abc", "x.txt.pdf", 415],
    [new Uint8Array(max + 1), "x.txt", 413], [Uint8Array.of(0xc3, 0x28), "x.txt", 415]]) {
    await assert.rejects(validateFile(new File([data], name)), { status });
  }
});

test("aucune régression du suivi, même après une réponse tardive", () => {
  assert.equal(advance("pending", "processing"), "in_progress");
  assert.equal(advance("completed", "processing"), "completed");
  assert.equal(advance("pending", "in_progress"), "in_progress");
  assert.equal(advance("in_progress", "pending"), "in_progress");
  for (const end of ["completed", "failed"]) {
    assert.equal(advance("in_progress", end), end);
    for (const late of ["pending", "in_progress", "completed", "failed"]) assert.equal(advance(end, late), end);
  }
  assert.throws(() => advance("pending", "unknown"), { status: 502 });
});

test("client et BFF, deux imports, suivi, bibliothèque et erreurs Problem Details", async t => {
  const config = { origin: "https://web.test", gateway: "https://gateway.test" };
  const calls = [];
  const uploads = [];
  const keys = [crypto.randomUUID(), crypto.randomUUID()];
  const library = "/api/v1/bibliotheque";
  const search = sourceUrls(query).api;
  let failure = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (!(url instanceof URL)) {
      const request = new Request(config.origin + url, init);
      request.headers.set("origin", config.origin);
      request.headers.set("cookie", "__Host-mozart=session");
      request.headers.set("x-request-id", "r25");
      return handle(request, config);
    }
    const path = url.pathname + url.search;
    calls.push(init.method + " " + path);
    if (failure) return Response.json({ status: failure, detail: "Erreur simulée" }, {
      status: failure, headers: { "Content-Type": "application/problem+json" },
    });
    if (init.method === "POST") {
      uploads.push(new Request(url, init));
      const importId = "i" + uploads.length;
      return Response.json({ importId, status: "pending" }, {
        status: 202, headers: { Location: "/api/v1/imports/" + importId },
      });
    }
    if (path === search) return Response.json({ items: [work] });
    if (path === library) return Response.json([book]);
    if (path === library + "/b1") return Response.json(book);
    return Response.json({ status: "completed" });
  });
  assert.deepEqual(await apiRequest(search), { items: [work] });
  for (const [index, input] of [work, file].entries()) {
    const job = await submitImport(input, keys[index]);
    assert.equal(job.status, "pending");
    assert.equal(job.path, "/api/v1/imports/i" + (index + 1));
    const headers = uploads[index].headers;
    assert.equal(headers.get("idempotency-key"), keys[index]);
    assert.equal(headers.get("authorization"), "Bearer session");
    const meta = await apiRequestWithMeta(job.path);
    assert.equal(meta.requestId, "r25");
    assert.equal(advance(job.status, meta.data.status), "completed");
  }
  assert.match(uploads[1].headers.get("content-type"), /^multipart\/form-data; boundary=/);
  const form = await uploads[1].formData();
  assert.deepEqual([...form.keys()], ["file"]);
  assert.equal(await form.get("file").text(), "été");
  assert.deepEqual(await apiRequest(library), [book]);
  assert.deepEqual(await apiRequest(library + "/b1"), book);
  assert.deepEqual(calls, ["GET " + search, "POST /api/v1/sources/libre/oeuvres/w1/imports",
    "GET /api/v1/imports/i1", "POST /api/v1/bibliotheque/imports", "GET /api/v1/imports/i2",
    "GET /api/v1/bibliotheque", "GET /api/v1/bibliotheque/b1"]);
  for (const [status, pattern] of [[400, /invalides/], [401, /expirée/], [404, /introuvable/],
    [409, /Conflit/], [413, /10 MiB/], [415, /UTF-8/], [502, /indisponible/], [504, /délai/]]) {
    failure = status;
    await assert.rejects(submitImport(file, crypto.randomUUID()), reason => {
      assert.ok(reason instanceof ApiError);
      assert.equal(reason.status, status);
      const info = libraryError(reason, "/bibliotheque");
      assert.match(info.message, pattern);
      assert.equal(info.requestId, "r25");
      if (status === 401) assert.equal(info.login, "/connexion?next=%2Fbibliotheque");
      if (status === 404) assert.equal(info.detail, "");
      return true;
    });
  }
  assert.ok(calls.every(call => !call.includes("/internal/")));
});

test("clavier, affichage à 360 px et navigation privée", async () => {
  const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");
  const css = await read("app/style.css");
  assert.match(css, /:focus-visible\s*\{\s*outline/);
  assert.match(css, /\.import form[^}]*minmax\(0, 1fr\)/);
  assert.match(css, /@media \(max-width: 46rem\)[^{]*\{\s*\.search[^}]*minmax\(0, 1fr\)/);
  const form = await read("components/ImportForm.tsx");
  assert.match(form, /<label>Fichier personnel[^<]*<input [^>]+type="file"/);
  assert.match(form, /<button [^>]*.*Actualiser<\/button>/);
  assert.match(form, /role="status"/);
  const sources = await read("app/sources/page.tsx");
  assert.match(sources, /<label>Source<select name="sourceId"/);
  assert.doesNotMatch(sources, /type="url"/);
  for (const path of ["bibliotheque", "bibliotheque/[bookId]"]) {
    assert.match(await read("app/" + path + "/page.tsx"), /<RequireAuth>/);
  }
  const reader = await read("app/livres/[bookId]/chapitres/[chapterNumber]/page.tsx");
  assert.match(reader, /\?source=bibliotheque/);
  for (const target of ["event.target.value", "previous", "next"]) assert.ok(reader.includes("base + " + target + " + suffix"));
});
