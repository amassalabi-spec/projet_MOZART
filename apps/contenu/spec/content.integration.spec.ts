import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { ConflictException, NotFoundException } from "@nestjs/common";
import { ContentService } from "../src/content.service";
import { MongoService } from "../src/mongo.service";
import type { SourceEligibility, SourceEligibilityProvider } from "../src/types";

const mongoAvailable = Boolean(process.env.MONGO_CONTENT_URI);

class TestCatalog implements SourceEligibilityProvider {
  eligibility: SourceEligibility = {
    publishable: true,
    processable: true,
    shareable: false,
    licenseId: "license-test",
    attribution: "Test attribution",
  };

  async requirePublishable(): Promise<SourceEligibility> {
    if (!this.eligibility.publishable || !this.eligibility.processable) {
      throw new ConflictException("Source is not authorized");
    }
    return this.eligibility;
  }
}

async function withContent(
  callback: (mongo: MongoService, content: ContentService, catalog: TestCatalog, userId: string) => Promise<void>,
): Promise<void> {
  const mongo = new MongoService();
  await mongo.onModuleInit();
  const catalog = new TestCatalog();
  const content = new ContentService(mongo, catalog);
  const userId = randomUUID();
  const importIds: string[] = [];
  const bookIds: string[] = [];

  try {
    await callback(mongo, content, catalog, userId);
  } finally {
    const ownedImports = await mongo.imports.find({ userId }).toArray();
    importIds.push(...ownedImports.map((entry) => entry._id));
    bookIds.push(...ownedImports.map((entry) => entry.bookId));
    if (importIds.length) {
      await mongo.stagedContent.deleteMany({ _id: { $in: importIds } });
      await mongo.outbox.deleteMany({ key: { $in: [...importIds, ...bookIds] } });
      await mongo.chapters.deleteMany({ bookId: { $in: bookIds } });
      await mongo.books.deleteMany({ _id: { $in: bookIds } });
      await mongo.imports.deleteMany({ _id: { $in: importIds } });
    }
    await mongo.onModuleDestroy();
  }
}

test("private imports are idempotent, transactional and owner-only", {
  skip: !mongoAvailable,
}, async () => {
  await withContent(async (mongo, content, _catalog, userId) => {
    const request = {
      userId,
      requestId: randomUUID(),
      idempotencyKey: "private-import-test",
    };
    const bytes = Buffer.from("Chapitre I\nPremier texte.\n\nChapitre II\nSecond texte.", "utf8");
    const accepted = await content.requestPrivateImport(request, "roman.txt", bytes);
    await assert.rejects(content.requestPrivateImport(request, "roman.pdf", bytes));
    await assert.rejects(
      content.getImportStatus(accepted.importId, randomUUID()),
      (error: unknown) => error instanceof NotFoundException && error.getStatus() === 404,
    );
    const replay = await content.requestPrivateImport(request, "roman.txt", bytes);
    assert.equal(replay.importId, accepted.importId);
    assert.equal(await mongo.imports.countDocuments({ userId }), 1);
    assert.equal(await mongo.outbox.countDocuments({ key: accepted.importId }), 1);
    assert.equal((await content.markImportProcessing(accepted.importId)).status, "processing");
    assert.equal((await content.markImportProcessing(accepted.importId)).status, "processing");

    const event = await mongo.outbox.findOne({ key: accepted.importId });
    assert.equal(event?.event.type, "contenu.import_prive_demande");
    assert.equal(event?.event.version, 2);
    assert.equal(JSON.stringify(event?.event).includes("Premier texte"), false);

    await assert.rejects(
      content.requestPrivateImport(request, "roman.txt", Buffer.from("Texte différent")),
      (error: unknown) => error instanceof ConflictException && error.getStatus() === 409,
    );

    await content.completeImport(accepted.importId);
    const book = await content.getPrivateBook(accepted.bookId, userId);
    assert.equal(book.chapterCount, 2);
    await assert.rejects(
      content.getBook(accepted.bookId, randomUUID()),
      (error: unknown) => error instanceof NotFoundException && error.getStatus() === 404,
    );
    await assert.rejects(
      content.getChapter(accepted.bookId, 1, randomUUID()),
      (error: unknown) => error instanceof NotFoundException && error.getStatus() === 404,
    );
    assert.equal(
      (await content.getChapter(accepted.bookId, 2, userId)).text,
      "Second texte.",
    );
    assert.equal(
      await mongo.outbox.countDocuments({ topic: "mozart.contenu.importe", key: accepted.bookId }),
      0,
    );
  });
});

test("source imports revalidate licenses and recover atomically after a failed transaction", {
  skip: !mongoAvailable,
}, async () => {
  await withContent(async (mongo, content, catalog, userId) => {
    const sourceWorkId = `work-${randomUUID()}`;
    const accepted = await content.requestSourceImport(
      { userId, requestId: randomUUID(), idempotencyKey: "source-import-test" },
      "configured-source",
      sourceWorkId,
    );
    const chapters = [{ chapterNumber: 1, title: "Chapitre 1", text: "Texte public." }];
    const collisionChapterId = randomUUID();
    await mongo.chapters.insertOne({
      _id: collisionChapterId,
      bookId: accepted.bookId,
      chapterNumber: 1,
      title: "Collision",
      text: "Test transactionnel",
      createdAt: new Date(),
    });

    await assert.rejects(content.completeImport(accepted.importId, "Œuvre publique", chapters));
    assert.equal(await mongo.books.findOne({ _id: accepted.bookId }), null);
    assert.equal((await mongo.imports.findOne({ _id: accepted.importId }))?.status, "pending");
    assert.equal(
      await mongo.outbox.countDocuments({
        topic: "mozart.contenu.importe",
        key: accepted.bookId,
      }),
      0,
    );
    await mongo.chapters.deleteOne({ _id: collisionChapterId });

    catalog.eligibility = { ...catalog.eligibility, licenseId: "license-revoked" };
    await assert.rejects(
      content.completeImport(accepted.importId, "Œuvre publique", chapters),
      (error: unknown) => error instanceof ConflictException && error.getStatus() === 409,
    );
    assert.equal(await mongo.books.findOne({ _id: accepted.bookId }), null);

    catalog.eligibility = { ...catalog.eligibility, licenseId: "license-test" };
    await content.completeImport(accepted.importId, "Œuvre publique", chapters);
    await content.completeImport(accepted.importId, "Œuvre publique", chapters);
    assert.equal(
      await mongo.outbox.countDocuments({
        topic: "mozart.contenu.importe",
        key: accepted.bookId,
      }),
      1,
    );
    const book = await content.getBook(accepted.bookId);
    assert.equal(book.licenseId, "license-test");
    assert.equal(
      (await mongo.outbox.findOne({ topic: "mozart.contenu.importe", key: accepted.bookId }))?.event.version,
      2,
    );
  });
});
