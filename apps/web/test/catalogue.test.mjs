import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { ApiError, apiRequest } from "../lib/api.ts";
import { handle } from "../lib/bff.ts";
import {
  catalogueError, catalogueUrls, chapterNavigation, chapterNumber, normalizeBook,
  normalizeChapter, normalizeChapters, normalizePage, parseQuery,
} from "../lib/catalogue.ts";

const book = { bookId: "b-1", title: "Candide", author: "Voltaire", language: "fr",
  sourceId: "gallica", licenseId: "DP", attribution: "BnF" };
const chapters = [{ chapterNumber: 3, title: "Suite" }, { chapterNumber: 1, title: "Début" }];
const query = parseQuery(new URLSearchParams("q=+été+%26+mer+&langue=fr&page=2&taille=5"));

test("recherche encodée, paramètres invalides et liens paginés", () => {
  assert.deepEqual(query, { q: "été & mer", langue: "fr", page: 2, taille: 5 });
  assert.equal(catalogueUrls(query).api, "/api/v1/livres?q=%C3%A9t%C3%A9+%26+mer&langue=fr&page=2&taille=5");
  assert.deepEqual(parseQuery(new URLSearchParams("page=-1&taille=2.1&langue=/")),
    { q: "", langue: "", page: 1, taille: 10 });
  const page = normalizePage({ items: [book], page: 2, pageSize: 5, total: 11 }, query);
  assert.equal(page.pages, 3);
  assert.equal(page.previous, catalogueUrls({ ...query, page: 1 }).href);
  assert.equal(page.next, catalogueUrls({ ...query, page: 3 }).href);
  assert.equal(normalizePage({ items: [], taille: 5, totalPages: 2 }, query).next, null);
});

test("variantes de fiche et exclusion de toute contradiction de publication", () => {
  const expected = { id: "b-1", title: "Candide", author: "Voltaire", language: "fr",
    source: "gallica", license: "DP", attribution: "BnF" };
  assert.deepEqual(normalizeBook({ ...book, status: "published" }), expected);
  assert.deepEqual(normalizeBook({ id: "b-1", titre: "Candide", auteur: "Voltaire", langue: "fr",
    source: { name: "gallica" }, licence: "DP", attribution: "BnF" }), expected);
  const excluded = [{ visibility: "private" }, { published: false }, { sourceId: "" }, { licenseId: "" },
    { statut: "draft" }, { publicationStatus: "failed" },
    ...["pending", "in_progress", "failed", "draft", "unknown"].map(status => ({ status }))];
  const items = excluded.map(flags => ({ ...book, published: true, ...flags }));
  assert.deepEqual(normalizePage({ items: [...items, book] }, query).books, [expected]);
});

test("catalogue vide et réponse invalide restent distincts", () => {
  const page = normalizePage({ items: [], page: 1, total: 0 }, query);
  assert.deepEqual(page.books, []);
  assert.equal(page.previous, null);
  assert.equal(page.next, null);
  assert.throws(() => normalizePage({}, query), { status: 502 });
});

test("tableau et enveloppe des chapitres, tri et navigation sans supposer des numéros consécutifs", () => {
  const list = normalizeChapters(chapters);
  assert.deepEqual(list, [{ number: 1, title: "Début" }, { number: 3, title: "Suite" }]);
  assert.deepEqual(normalizeChapters({ items: [...chapters, null, { chapterNumber: 0 }] }), list);
  assert.deepEqual(chapterNavigation(list, 1), { previous: undefined, next: 3 });
  assert.deepEqual(chapterNavigation(list, 3), { previous: 1, next: undefined });
  assert.throws(() => normalizeChapter({ ...chapters[0], bookId: "b", text: "texte" }, "b", 1), { status: 502 });
});

test("chapitre invalide et messages de lecture", () => {
  for (const value of [-1, 0, "0", "", "2.4", "1e2", "abc", null, 2 ** 53]) {
    assert.equal(chapterNumber(value), null);
  }
  assert.equal(chapterNumber("12"), 12);
  const message = (status, view = "chapter") => catalogueError(new ApiError(status), view, "/").message;
  assert.equal(message(404), "Chapitre introuvable");
  assert.match(message(404, "book"), /Œuvre introuvable/);
  assert.match(message(400), /invalides/);
  assert.match(message(502), /indisponible/);
  assert.match(message(504), /délai/);
  assert.match(catalogueError(new TypeError(), "book", "/").message, /réseau/);
  assert.equal(catalogueError(new ApiError(401), "chapter", "//evil.test").login, "/connexion?next=%2Fespace");
});

test("client JSON et BFF vers la passerelle HTTP pour les quatre routes, 404 et 401", async t => {
  const root = "/api/v1/livres/b-1";
  const list = root + "/chapitres";
  const routes = new Map([
    [catalogueUrls(query).api, { items: [book], total: 6 }], [root, book], [list, chapters],
    [list + "/1", { ...chapters[1], bookId: "b-1", text: "Il y avait…" }],
  ]);
  const calls = [];
  const server = createServer((req, res) => {
    calls.push([req.method, req.url, req.headers["x-request-id"]]);
    const status = routes.has(req.url) ? 200 : req.url === list + "/3" ? 401 : 404;
    res.writeHead(status, { "Content-Type": status === 200 ? "application/json" : "application/problem+json" });
    res.end(JSON.stringify(routes.get(req.url) ?? { status, detail: "Accès impossible" }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
  const config = { origin: "https://lecture.test", gateway: "http://127.0.0.1:" + server.address().port };
  const fetchUpstream = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url, init) => {
    if (url instanceof URL) return fetchUpstream(url, init);
    return handle(new Request(config.origin + url, { ...init, headers: { "x-request-id": "r24" } }), config);
  });
  for (const [url, body] of routes) assert.deepEqual(await apiRequest(url), body);
  for (const [url, status] of [[root + "x", 404], [list + "/99", 404], [list + "/3", 401]]) {
    await assert.rejects(apiRequest(url), error => {
      assert.equal(error.status, status);
      const info = catalogueError(error, "chapter", url.slice(7));
      assert.equal(info.detail, "Accès impossible");
      assert.equal(info.requestId, "r24");
      if (status === 401) assert.equal(info.login, "/connexion?next=%2Flivres%2Fb-1%2Fchapitres%2F3");
      return true;
    });
  }
  assert.deepEqual(calls, [...routes.keys(), root + "x", list + "/99", list + "/3"].map(url => ["GET", url, "r24"]));
});

test("garde-fous statiques pour le clavier et les écrans de 360 px", async () => {
  const read = path => readFile(new URL("../app/" + path, import.meta.url), "utf8");
  const css = await read("style.css");
  assert.match(css, /:focus-visible\s*\{\s*outline: 3px solid/);
  assert.match(css, /@media \(max-width: 46rem\)\s*\{\s*\.search[^}]*minmax\(0, 1fr\)/);
  assert.match(css, /\.collection select[^{]*\{[^}]*min-width: 0; max-width: 100%/);
  assert.match(css, /\.prose\s*\{[^}]*overflow-wrap: anywhere/);
  const reader = await read("livres/[bookId]/chapitres/[chapterNumber]/page.tsx");
  assert.match(reader, /Taille du texte<select/);
  assert.match(reader, /Chapitre<select/);
  assert.match(reader, /<a href=\{base \+ next \+ suffix\}/);
});
