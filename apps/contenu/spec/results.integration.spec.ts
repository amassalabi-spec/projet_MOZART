import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  ConflictException,
  NotFoundException,
  UnsupportedMediaTypeException,
} from "@nestjs/common";
import { MongoService } from "../src/mongo.service";
import { ResultsService } from "../src/results.service";
import type { SourceEligibility, SourceEligibilityProvider } from "../src/types";

const mongoAvailable = Boolean(process.env.MONGO_CONTENT_URI);

class TestCatalog implements SourceEligibilityProvider {
  eligibility: SourceEligibility = {
    publishable: true,
    processable: true,
    shareable: true,
    licenseId: "license-result-test",
    attribution: "Test attribution",
  };

  async requirePublishable(): Promise<SourceEligibility> {
    return this.eligibility;
  }

  async checkShareable(): Promise<SourceEligibility | null> {
    return this.eligibility.shareable ? this.eligibility : null;
  }
}

function wavBytes(dataBytes = 256): Buffer {
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write("RIFF", 0, "ascii");
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write("WAVE", 8, "ascii");
  buffer.write("fmt ", 12, "ascii");
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(16_000, 24);
  buffer.writeUInt32LE(32_000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36, "ascii");
  buffer.writeUInt32LE(dataBytes, 40);
  for (let index = 0; index < dataBytes; index += 2) {
    buffer.writeInt16LE((index * 7) % 30_000, 44 + index);
  }
  return buffer;
}

async function withResults(
  callback: (
    mongo: MongoService,
    results: ResultsService,
    catalog: TestCatalog,
    seedBook: (options: {
      visibility: "private" | "public";
      ownerUserId?: string;
      sourceWorkId?: string;
      licenseId?: string;
    }) => Promise<{ bookId: string; userId: string; sourceWorkId: string }>,
  ) => Promise<void>,
): Promise<void> {
  const mongo = new MongoService();
  await mongo.onModuleInit();
  const catalog = new TestCatalog();
  const results = new ResultsService(mongo, catalog);
  const userIds: string[] = [];
  const bookIds: string[] = [];
  const sourceWorkIds: string[] = [];

  const seedBook = async (options: {
    visibility: "private" | "public";
    ownerUserId?: string;
    sourceWorkId?: string;
    licenseId?: string;
  }): Promise<{ bookId: string; userId: string; sourceWorkId: string }> => {
    const bookId = randomUUID();
    const userId = options.ownerUserId ?? randomUUID();
    userIds.push(userId);
    bookIds.push(bookId);
    const sourceWorkId = options.sourceWorkId ?? `work-${randomUUID()}`;
    sourceWorkIds.push(sourceWorkId);
    await mongo.books.insertOne({
      _id: bookId,
      visibility: options.visibility,
      ...(options.visibility === "private" ? { ownerUserId: userId } : {}),
      title: "Livre de test",
      ...(options.visibility === "public"
        ? {
          sourceId: "test-source",
          sourceWorkId,
          licenseId: options.licenseId ?? catalog.eligibility.licenseId,
          attribution: catalog.eligibility.attribution,
        }
        : {}),
      contentVersion: 1,
      chapterCount: 1,
      createdAt: new Date(),
    });
    await mongo.chapters.insertOne({
      _id: randomUUID(),
      bookId,
      chapterNumber: 1,
      title: "Chapitre 1",
      text: "Première phrase. Deuxième phrase.",
      createdAt: new Date(),
    });
    return { bookId, userId, sourceWorkId };
  };

  try {
    await callback(mongo, results, catalog, seedBook);
  } finally {
    const ownedResults = await mongo.results.find({
      $or: [
        { userId: { $in: userIds } },
        { bookId: { $in: bookIds } },
      ],
    }).toArray();
    const artifactIds = ownedResults
      .map((result) => result.artifactId)
      .filter((value): value is string => Boolean(value));
    const mediaFiles = await mongo.db.collection("media.files").find({
      $or: [
        { "metadata.userId": { $in: userIds } },
        { "metadata.requestId": { $in: ownedResults.map((result) => result.requestId) } },
      ],
    }).toArray();
    for (const file of mediaFiles) {
      try {
        await mongo.mediaBucket().delete(file._id);
      } catch {
        // File may already have been removed by a test.
      }
    }
    if (artifactIds.length) await mongo.artifacts.deleteMany({ _id: { $in: artifactIds } });
    if (sourceWorkIds.length) {
      await mongo.artifacts.deleteMany({
        "provenance.sourceWorkId": { $in: sourceWorkIds },
      });
    }
    await mongo.results.deleteMany({
      $or: [
        { userId: { $in: userIds } },
        { bookId: { $in: bookIds } },
      ],
    });
    await mongo.resultContexts.deleteMany({
      $or: [
        { userId: { $in: userIds } },
        { bookId: { $in: bookIds } },
      ],
    });
    if (bookIds.length) {
      await mongo.chapters.deleteMany({ bookId: { $in: bookIds } });
      await mongo.books.deleteMany({ _id: { $in: bookIds } });
    }
    await mongo.onModuleDestroy();
  }
}

test("private summary results are owner-only, idempotent and never shared", {
  skip: !mongoAvailable,
}, async () => {
  await withResults(async (mongo, results, catalog, seedBook) => {
    const { bookId, userId } = await seedBook({ visibility: "private" });
    const requestId = randomUUID();
    const privateText = `Résumé privé de ${requestId}.`;
    const context = {
      requestId,
      userId,
      bookId,
      chapterNumber: 1,
      task: "summary",
      options: { language: "fr", summaryLength: "short" },
      processorVersion: "1.0.0",
    };

    const miss = await results.resolveCache(context);
    assert.deepEqual(miss, { cacheHit: false });
    const stored = await results.storeResult(requestId, "summary", {
      userId,
      bookId,
      chapterNumber: 1,
      options: context.options,
      processorVersion: context.processorVersion,
      text: privateText,
    });
    assert.equal(typeof stored.resultId, "string");
    const replay = await results.storeResult(requestId, "summary", {
      userId,
      text: privateText,
    });
    assert.equal(replay.resultId, stored.resultId);
    assert.equal(await mongo.results.countDocuments({ requestId }), 1);
    const doc = await mongo.results.findOne({ requestId });
    assert.equal(doc?.shareable, false);
    assert.equal(doc?.artifactId, undefined);

    const ownerView = await results.getPublicResult(String(stored.resultId), userId);
    assert.equal(ownerView.text, privateText);
    assert.equal(ownerView.resultId, stored.resultId);
    await assert.rejects(
      results.getPublicResult(String(stored.resultId), randomUUID()),
      (error: unknown) => error instanceof NotFoundException && error.getStatus() === 404,
    );
    await assert.rejects(
      results.getPublicResult(randomUUID(), userId),
      (error: unknown) => error instanceof NotFoundException && error.getStatus() === 404,
    );

    await assert.rejects(
      results.resolveCache({ ...context, userId: randomUUID() }),
      (error: unknown) => error instanceof NotFoundException && error.getStatus() === 404,
    );
    await assert.rejects(
      results.resolveCache({ ...context, options: { language: "en" } }),
      (error: unknown) => error instanceof ConflictException && error.getStatus() === 409,
    );
    await assert.rejects(
      results.storeResult(requestId, "summary", { userId: randomUUID(), text: "Autre" }),
      (error: unknown) => error instanceof ConflictException && error.getStatus() === 409,
    );
    await assert.rejects(
      results.storeResult(randomUUID(), "summary", { userId, text: "Sans contexte" }),
      (error: unknown) => error instanceof ConflictException && error.getStatus() === 409,
    );
    assert.equal(await mongo.artifacts.countDocuments({ text: privateText }), 0);
    assert.equal(catalog.eligibility.shareable, true);
  });
});

test("shared artifacts are reused across requests while references stay per-owner and invalidated", {
  skip: !mongoAvailable,
}, async () => {
  await withResults(async (mongo, results, catalog, seedBook) => {
    const { bookId, userId: owner, sourceWorkId } = await seedBook({
      visibility: "public",
      sourceWorkId: `work-${randomUUID()}`,
    });
    const otherUser = randomUUID();
    const options = { language: "fr", summaryLength: "short" };
    const base = {
      bookId,
      chapterNumber: 1,
      task: "summary",
      options,
      processorVersion: "1.0.0",
    };

    const firstRequest = randomUUID();
    assert.deepEqual(await results.resolveCache({ ...base, requestId: firstRequest, userId: owner }), {
      cacheHit: false,
    });
    const first = await results.storeResult(firstRequest, "summary", {
      userId: owner,
      bookId,
      chapterNumber: 1,
      options,
      processorVersion: "1.0.0",
      text: "Résumé partagé.",
    });

    const secondRequest = randomUUID();
    const hit = await results.resolveCache({
      ...base,
      requestId: secondRequest,
      userId: otherUser,
    });
    assert.equal(hit.cacheHit, true);
    assert.notEqual(hit.resultId, first.resultId);
    assert.equal(await mongo.artifacts.countDocuments({ "provenance.sourceWorkId": sourceWorkId }), 1);
    assert.equal(await mongo.results.countDocuments({ requestId: secondRequest }), 1);
    const secondOwnerView = await results.getPublicResult(String(hit.resultId), otherUser);
    assert.equal(secondOwnerView.text, "Résumé partagé.");
    await assert.rejects(
      results.getPublicResult(String(hit.resultId), owner),
      (error: unknown) => error instanceof NotFoundException && error.getStatus() === 404,
    );

    const differentOptions = await results.resolveCache({
      ...base,
      requestId: randomUUID(),
      userId: otherUser,
      options: { language: "fr", summaryLength: "long" },
    });
    assert.equal(differentOptions.cacheHit, false);
    const differentVersion = await results.resolveCache({
      ...base,
      requestId: randomUUID(),
      userId: otherUser,
      processorVersion: "2.0.0",
    });
    assert.equal(differentVersion.cacheHit, false);

    await mongo.books.updateOne({ _id: bookId }, { $set: { contentVersion: 2 } });
    const newVersion = await results.resolveCache({
      ...base,
      requestId: randomUUID(),
      userId: otherUser,
    });
    assert.equal(newVersion.cacheHit, false);

    catalog.eligibility = { ...catalog.eligibility, shareable: false };
    const revokedRequest = randomUUID();
    const revoked = await results.resolveCache({
      ...base,
      requestId: revokedRequest,
      userId: otherUser,
    });
    assert.equal(revoked.cacheHit, false);
    const revokedStored = await results.storeResult(revokedRequest, "summary", {
      userId: otherUser,
      bookId,
      chapterNumber: 1,
      options,
      processorVersion: "1.0.0",
      text: "Résumé privé après retrait.",
    });
    assert.equal(await mongo.artifacts.countDocuments({ "provenance.sourceWorkId": sourceWorkId }), 1);
    const revokedDoc = await mongo.results.findOne({ _id: String(revokedStored.resultId) });
    assert.equal(revokedDoc?.shareable, false);
    assert.equal(revokedDoc?.artifactId, undefined);
    assert.equal(revokedDoc?.text, "Résumé privé après retrait.");
  });
});

test("audio staging validates WAV files and results reference validated GridFS media", {
  skip: !mongoAvailable,
}, async () => {
  await withResults(async (mongo, results, _catalog, seedBook) => {
    const { bookId, userId } = await seedBook({ visibility: "private" });
    const otherUser = randomUUID();
    const requestId = randomUUID();
    const options = { voice: "default" };
    const resolved = await results.resolveCache({
      requestId,
      userId,
      bookId,
      chapterNumber: 1,
      task: "audio",
      options,
      processorVersion: "1.0.0",
    });
    assert.equal(resolved.cacheHit, false);

    await assert.rejects(
      results.storeResult(requestId, "audio", {
        userId,
        bookId,
        chapterNumber: 1,
        options,
        processorVersion: "1.0.0",
        audioBase64: Buffer.from("not a wav").toString("base64"),
      }),
      (error: unknown) => error instanceof UnsupportedMediaTypeException,
    );
    assert.equal(await mongo.results.countDocuments({ requestId }), 0);
    assert.equal(await mongo.db.collection("media.files").countDocuments({ "metadata.requestId": requestId }), 0);

    const wav = wavBytes();
    const stored = await results.storeResult(requestId, "audio", {
      userId,
      bookId,
      chapterNumber: 1,
      options,
      processorVersion: "1.0.0",
      audioBase64: wav.toString("base64"),
    });
    const resultDoc = await mongo.results.findOne({ _id: String(stored.resultId) });
    assert.ok(resultDoc?.fileId);
    const file = await mongo.db.collection("media.files").findOne({ _id: resultDoc.fileId });
    assert.equal((file?.metadata as { status?: string } | undefined)?.status, "validated");
    assert.equal(file?.length, wav.length);
    assert.equal(stored.mediaUrl, `/api/v1/medias/${stored.mediaId}`);

    const ownedMedia = await results.getOwnedMedia(String(stored.mediaId), userId);
    assert.equal(ownedMedia.totalBytes, wav.length);
    assert.equal(ownedMedia.mimeType, "audio/wav");
    await assert.rejects(
      results.getOwnedMedia(String(stored.mediaId), otherUser),
      (error: unknown) => error instanceof NotFoundException && error.getStatus() === 404,
    );
    await assert.rejects(
      results.getOwnedMedia(String(stored.mediaId), randomUUID()),
      (error: unknown) => error instanceof NotFoundException && error.getStatus() === 404,
    );
  });
});

test("concurrent shared result writes keep one artifact and one reference per request", {
  skip: !mongoAvailable,
}, async () => {
  await withResults(async (mongo, results, _catalog, seedBook) => {
    const { bookId, userId, sourceWorkId } = await seedBook({ visibility: "public" });
    const options = { language: "fr" };
    const requests = [randomUUID(), randomUUID()];
    for (const requestId of requests) {
      await results.resolveCache({
        requestId,
        userId,
        bookId,
        chapterNumber: 1,
        task: "summary",
        options,
        processorVersion: "1.0.0",
      });
    }
    const stored = await Promise.all(requests.map((requestId) =>
      results.storeResult(requestId, "summary", {
        userId,
        bookId,
        chapterNumber: 1,
        options,
        processorVersion: "1.0.0",
        text: "Résumé concurrent.",
      })
    ));
    assert.notEqual(stored[0].resultId, stored[1].resultId);
    assert.equal(await mongo.artifacts.countDocuments({ "provenance.sourceWorkId": sourceWorkId }), 1);
    assert.equal(await mongo.results.countDocuments({ requestId: { $in: requests } }), 2);
    const docs = await mongo.results.find({ requestId: { $in: requests } }).toArray();
    assert.equal(new Set(docs.map((doc) => doc.artifactId)).size, 1);
  });
});

test("shared audio stores one validated GridFS file while each request keeps private access", {
  skip: !mongoAvailable,
}, async () => {
  await withResults(async (mongo, results, _catalog, seedBook) => {
    const { bookId, userId: firstUser, sourceWorkId } = await seedBook({ visibility: "public" });
    const secondUser = randomUUID();
    const thirdUser = randomUUID();
    const options = { voice: "default" };
    const wav = wavBytes(384);
    const firstRequest = randomUUID();
    assert.equal(
      (await results.resolveCache({
        requestId: firstRequest,
        userId: firstUser,
        bookId,
        chapterNumber: 1,
        task: "audio",
        options,
        processorVersion: "1.0.0",
      })).cacheHit,
      false,
    );
    const first = await results.storeResult(firstRequest, "audio", {
      userId: firstUser,
      bookId,
      chapterNumber: 1,
      options,
      processorVersion: "1.0.0",
      audioBase64: wav.toString("base64"),
    });

    const secondRequest = randomUUID();
    const hit = await results.resolveCache({
      requestId: secondRequest,
      userId: secondUser,
      bookId,
      chapterNumber: 1,
      task: "audio",
      options,
      processorVersion: "1.0.0",
    });
    assert.equal(hit.cacheHit, true);
    assert.notEqual(hit.resultId, first.resultId);
    assert.equal(await mongo.artifacts.countDocuments({ "provenance.sourceWorkId": sourceWorkId }), 1);
    const media = await mongo.db.collection("media.files").find({
      "metadata.requestId": { $in: [firstRequest, secondRequest] },
    }).toArray();
    assert.equal(media.length, 1);
    assert.equal(media[0].metadata.status, "validated");
    assert.equal(media[0].metadata.mediaId, first.mediaId);

    const secondView = await results.getPublicResult(String(hit.resultId), secondUser);
    assert.equal(secondView.mediaId, first.mediaId);
    const secondMedia = await results.getOwnedMedia(String(secondView.mediaId), secondUser);
    assert.equal(secondMedia.totalBytes, wav.length);
    await assert.rejects(
      results.getOwnedMedia(String(secondView.mediaId), thirdUser),
      (error: unknown) => error instanceof NotFoundException && error.getStatus() === 404,
    );
    await assert.rejects(
      results.getPublicResult(String(hit.resultId), firstUser),
      (error: unknown) => error instanceof NotFoundException && error.getStatus() === 404,
    );
    const firstMedia = await results.getOwnedMedia(String(first.mediaId), firstUser);
    assert.equal(firstMedia.totalBytes, wav.length);
  });
});
