import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { approvedWorks, Sources } from "../src/sources";
import { CatalogueService, searchParams } from "../src/catalogue.service";
import { migrate, openDatabase } from "../src/migrate";
import { CatalogueController } from "../src/catalogue.controller";

const work = { title: "Lumière", author: "Ada", language: "fr", licenseId: "CC0-1.0",
  attribution: "Test", publishable: true, processable: true, sourceId: "test", sourceWorkId: "un" };

test("seules les sources configurées et les œuvres autorisées sont proposées", () => {
  const works = approvedWorks([work, { ...work, sourceId: "absent" }, { ...work, licenseId: "" },
    { ...work, publishable: false }, { ...work, processable: false }], ["test"]);
  assert.deepEqual(works, [{ ...work, shareable: false }]);
  assert.throws(() => approvedWorks([work, work], ["test"]));
});

test("pagination et paramètres bornés", () => {
  assert.equal(searchParams({ page: "3", taille: "10" }).offset, 20);
  for (const params of [{ page: "-1" }, { taille: "101" }, { q: ["a"] }, { langue: "1" }]) {
    assert.throws(() => searchParams(params));
  }
});

test("PostgreSQL, provenance et licence actives, recherche et fiche",
  { skip: !process.env.CATALOG_DATABASE_URL }, async t => {
    const db = openDatabase();
    const id = randomUUID();
    const sources = new Sources();
    sources.works.push({ ...work, sourceWorkId: id, shareable: false });
    const service = new CatalogueService(sources);
    t.after(async () => {
      await service.onModuleDestroy();
      try { await db.query("DELETE FROM public_books WHERE book_id=$1", [id]); }
      finally { await db.end(); }
    });
    await migrate(db);
    await migrate(db);
    const controller = new CatalogueController(service, sources);
    assert.throws(() => controller.eligibility("test", id));
    assert.equal(service.search({ q: "ADA" }).total, 1);
    await assert.rejects(service.book(id));
    await db.query("INSERT INTO public_books(book_id,source_id,source_work_id,license_id,chapter_count,content_version) VALUES ($1,'test',$2,'CC0-1.0',2,1)", [id, id]);
    assert.equal((await service.book(id)).title, work.title);
    assert.equal((await service.books({ q: "ada", langue: "fr" })).total, 1);
    assert.equal((await service.books({ langue: "en" })).total, 0);
    sources.works.pop();
    assert.equal((await service.books({})).total, 0);
    await assert.rejects(service.book(id));
  });
