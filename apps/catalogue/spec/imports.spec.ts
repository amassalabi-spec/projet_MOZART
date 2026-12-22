import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { parseImport, project } from "../src/imports.consumer";
import { Sources } from "../src/sources";
import { migrate, openDatabase } from "../src/migrate";

const key = randomUUID();
const data = { bookId: key, contentVersion: 2, chapterCount: 3, sourceId: "atelier", sourceWorkId: key, licenseId: "CC0-1.0" };
const event = { id: randomUUID(), correlationId: randomUUID(), time: new Date().toISOString(),
  source: "contenu", type: "contenu.importe", version: 2, data };
const sources = new Sources();
sources.works.push({ ...data, title: "Test", author: "Test", language: "fr", attribution: "Test",
  processable: true, publishable: true, shareable: false });

test("la projection refuse v1, livre privé, clé incorrecte et licence absente ou différente", () => {
  assert.ok(parseImport(JSON.stringify(event), key, sources));
  assert.equal(parseImport(JSON.stringify(event), randomUUID(), sources), undefined);
  for (const input of [{ ...event, version: 1 }, { ...event, data: { ...data, userId: randomUUID() } },
    { ...event, data: { ...data, licenseId: undefined } }, { ...event, data: { ...data, licenseId: "inconnue" } },
    { ...event, data: { ...data, sourceId: "absent" } }]) {
    assert.equal(parseImport(JSON.stringify(input), key, sources), undefined);
  }
});

test("JSON invalide sans fuite, échec de DLQ propagé et reprises SQL bornées", async () => {
  const delays: number[] = [];
  const letters: Record<string, unknown>[] = [];
  const handler = { db: { query: async (): Promise<never> => { throw new Error("offline"); } },
    sources, sleep: async (ms: number) => { delays.push(ms); },
    deadLetter: async (value: Record<string, unknown>) => { letters.push(value); } };
  await project("{prive", key, handler);
  assert.equal(JSON.stringify(letters).includes("prive"), false);
  await assert.rejects(project("", key, { ...handler, deadLetter: async () => { throw new Error(); } }));
  await project(JSON.stringify(event), key, handler);
  assert.deepEqual(delays, [2000, 4000, 8000]);
  assert.equal(letters[1].attempts, 4);
});

test("une répétition et une version tardive conservent une seule fiche récente",
  { skip: !process.env.CATALOG_DATABASE_URL }, async () => {
    const db = openDatabase();
    try {
      await migrate(db);
      for (const contentVersion of [2, 2, 1]) {
        await project(JSON.stringify({ ...event, data: { ...data, contentVersion } }), key,
          { db, sources, deadLetter: async () => assert.fail() });
      }
      const result = await db.query("SELECT content_version FROM public_books WHERE book_id=$1", [key]);
      assert.deepEqual(result.rows, [{ content_version: 2 }]);
    } finally {
      try { await db.query("DELETE FROM public_books WHERE book_id=$1", [key]); }
      finally { await db.end(); }
    }
  });
