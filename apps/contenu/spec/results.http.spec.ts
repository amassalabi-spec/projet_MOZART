import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import express from "express";
import type { NextFunction, Response } from "express";
import { NestFactory } from "@nestjs/core";
import type { INestApplication } from "@nestjs/common";
import { AppModule } from "../src/app.module";
import { ProblemDetailsFilter } from "../src/http-errors.filter";
import { MongoService } from "../src/mongo.service";
import { ResultsService } from "../src/results.service";

const mongoAvailable = Boolean(process.env.MONGO_CONTENT_URI);
const GATEWAY_TOKEN = process.env.GATEWAY_SERVICE_TOKEN ?? "mozart-gateway-local-only";
const WORKER_TOKEN = process.env.WORKER_SERVICE_TOKEN ?? "mozart-worker-local-only";

interface RequestWithId {
  header(name: string): string | undefined;
  requestId?: string;
}

function wavBytes(dataBytes = 512): Buffer {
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
    buffer.writeInt16LE((index * 11) % 20_000, 44 + index);
  }
  return buffer;
}

async function createApp(): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule, { bodyParser: false, logger: false });
  app.use(express.json({ limit: "16mb" }));
  app.use((request: RequestWithId, response: Response, next: NextFunction) => {
    const incoming = request.header("x-request-id");
    request.requestId = incoming && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(incoming)
      ? incoming
      : randomUUID();
    response.setHeader("X-Request-Id", request.requestId);
    next();
  });
  app.useGlobalFilters(new ProblemDetailsFilter());
  await app.listen(0, "127.0.0.1");
  return app;
}

test("result and media HTTP routes enforce ownership, ranges and Problem Details", {
  skip: !mongoAvailable,
}, async () => {
  const app = await createApp();
  const mongo = app.get(MongoService);
  const results = app.get(ResultsService);
  const baseUrl = await app.getUrl();
  const owner = randomUUID();
  const other = randomUUID();
  const bookId = randomUUID();
  const chapterId = randomUUID();
  const requestId = randomUUID();
  const summaryRequestId = randomUUID();
  const options = { voice: "default" };
  const wav = wavBytes();

  try {
    await mongo.books.insertOne({
      _id: bookId,
      visibility: "private",
      ownerUserId: owner,
      title: "Livre audio privé",
      contentVersion: 1,
      chapterCount: 1,
      createdAt: new Date(),
    });
    await mongo.chapters.insertOne({
      _id: chapterId,
      bookId,
      chapterNumber: 1,
      title: "Chapitre audio",
      text: "Texte à lire.",
      createdAt: new Date(),
    });

    await results.resolveCache({
      requestId,
      userId: owner,
      bookId,
      chapterNumber: 1,
      task: "audio",
      options,
      processorVersion: "1.0.0",
    });
    const audio = await results.storeResult(requestId, "audio", {
      userId: owner,
      bookId,
      chapterNumber: 1,
      options,
      processorVersion: "1.0.0",
      audioBase64: wav.toString("base64"),
    });
    await results.resolveCache({
      requestId: summaryRequestId,
      userId: owner,
      bookId,
      chapterNumber: 1,
      task: "summary",
      options: {},
      processorVersion: "1.0.0",
    });
    const summary = await results.storeResult(summaryRequestId, "summary", {
      userId: owner,
      text: "Résumé HTTP.",
    });

    const internalHeaders = {
      "x-service-token": WORKER_TOKEN,
      "x-request-id": randomUUID(),
    };
    const internalUnauthorized = await fetch(`${baseUrl}/internal/results/cache/resolve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        requestId: randomUUID(),
        userId: owner,
        bookId,
        chapterNumber: 1,
        task: "summary",
        options: {},
        processorVersion: "1.0.0",
      }),
    });
    assert.equal(internalUnauthorized.status, 401);

    const internalGet = await fetch(
      `${baseUrl}/internal/results/${requestId}/audio`,
      { headers: internalHeaders },
    );
    assert.equal(internalGet.status, 200);
    assert.equal((await internalGet.json() as { resultId: string }).resultId, audio.resultId);

    const publicHeaders = {
      "x-service-token": GATEWAY_TOKEN,
      "x-user-id": owner,
    };
    const resultResponse = await fetch(`${baseUrl}/api/v1/resultats/${audio.resultId}`, {
      headers: publicHeaders,
    });
    assert.equal(resultResponse.status, 200);
    assert.equal(resultResponse.headers.get("x-request-id") !== null, true);
    const resultBody = await resultResponse.json() as Record<string, unknown>;
    assert.equal(resultBody.mediaId, audio.mediaId);
    assert.equal(resultBody.mediaUrl, `/api/v1/medias/${audio.mediaId}`);
    assert.equal(resultBody.mimeType, "audio/wav");
    assert.equal(JSON.stringify(resultBody).includes("RIFF"), false);

    const summaryResponse = await fetch(`${baseUrl}/api/v1/resultats/${summary.resultId}`, {
      headers: publicHeaders,
    });
    assert.equal(summaryResponse.status, 200);
    assert.equal((await summaryResponse.json() as { text: string }).text, "Résumé HTTP.");

    const otherResult = await fetch(`${baseUrl}/api/v1/resultats/${summary.resultId}`, {
      headers: { "x-service-token": GATEWAY_TOKEN, "x-user-id": other },
    });
    assert.equal(otherResult.status, 404);
    assert.equal(otherResult.headers.get("content-type")?.startsWith("application/problem+json"), true);
    const otherProblem = await otherResult.json() as { status: number; detail: string };
    assert.equal(otherProblem.status, 404);

    const missingResult = await fetch(`${baseUrl}/api/v1/resultats/${randomUUID()}`, {
      headers: publicHeaders,
    });
    assert.equal(missingResult.status, 404);

    const fullMedia = await fetch(`${baseUrl}/api/v1/medias/${audio.mediaId}`, {
      headers: publicHeaders,
    });
    assert.equal(fullMedia.status, 200);
    assert.equal(fullMedia.headers.get("content-type"), "audio/wav");
    assert.equal(fullMedia.headers.get("accept-ranges"), "bytes");
    assert.equal(fullMedia.headers.get("content-length"), String(wav.length));
    assert.deepEqual(Buffer.from(await fullMedia.arrayBuffer()), wav);

    const firstRange = await fetch(`${baseUrl}/api/v1/medias/${audio.mediaId}`, {
      headers: { ...publicHeaders, range: "bytes=0-15" },
    });
    assert.equal(firstRange.status, 206);
    assert.equal(firstRange.headers.get("content-range"), `bytes 0-15/${wav.length}`);
    assert.equal(firstRange.headers.get("content-length"), "16");
    assert.deepEqual(Buffer.from(await firstRange.arrayBuffer()), wav.subarray(0, 16));

    const openRange = await fetch(`${baseUrl}/api/v1/medias/${audio.mediaId}`, {
      headers: { ...publicHeaders, range: "bytes=44-" },
    });
    assert.equal(openRange.status, 206);
    assert.equal(
      openRange.headers.get("content-range"),
      `bytes 44-${wav.length - 1}/${wav.length}`,
    );
    assert.deepEqual(Buffer.from(await openRange.arrayBuffer()), wav.subarray(44));

    const suffixRange = await fetch(`${baseUrl}/api/v1/medias/${audio.mediaId}`, {
      headers: { ...publicHeaders, range: "bytes=-10" },
    });
    assert.equal(suffixRange.status, 206);
    assert.equal(
      suffixRange.headers.get("content-range"),
      `bytes ${wav.length - 10}-${wav.length - 1}/${wav.length}`,
    );
    assert.deepEqual(Buffer.from(await suffixRange.arrayBuffer()), wav.subarray(wav.length - 10));

    const invalidRangeId = randomUUID();
    const invalidRange = await fetch(`${baseUrl}/api/v1/medias/${audio.mediaId}`, {
      headers: {
        ...publicHeaders,
        range: "bytes=999999-",
        "x-request-id": invalidRangeId,
      },
    });
    assert.equal(invalidRange.status, 416);
    assert.equal(invalidRange.headers.get("content-range"), `bytes */${wav.length}`);
    assert.equal(invalidRange.headers.get("content-type")?.startsWith("application/problem+json"), true);
    assert.equal(invalidRange.headers.get("x-request-id"), invalidRangeId);
    const rangeProblem = await invalidRange.json() as {
      status: number;
      title: string;
      requestId: string;
    };
    assert.equal(rangeProblem.status, 416);
    assert.equal(rangeProblem.requestId, invalidRangeId);

    const reversedRange = await fetch(`${baseUrl}/api/v1/medias/${audio.mediaId}`, {
      headers: { ...publicHeaders, range: "bytes=10-5" },
    });
    assert.equal(reversedRange.status, 416);

    const crossOwnerMedia = await fetch(`${baseUrl}/api/v1/medias/${audio.mediaId}`, {
      headers: {
        "x-service-token": GATEWAY_TOKEN,
        "x-user-id": other,
        range: "bytes=0-15",
      },
    });
    assert.equal(crossOwnerMedia.status, 404);
    assert.equal(crossOwnerMedia.headers.get("content-type")?.startsWith("application/problem+json"), true);
    assert.equal(crossOwnerMedia.headers.get("content-range"), null);
    const crossBody = Buffer.from(await crossOwnerMedia.arrayBuffer());
    assert.equal(crossBody.includes(Buffer.from("RIFF")), false);

    const missingMedia = await fetch(`${baseUrl}/api/v1/medias/${randomUUID()}`, {
      headers: publicHeaders,
    });
    assert.equal(missingMedia.status, 404);
  } finally {
    const mediaFiles = await mongo.db.collection("media.files").find({
      "metadata.requestId": { $in: [requestId, summaryRequestId] },
    }).toArray();
    for (const file of mediaFiles) {
      try {
        await mongo.mediaBucket().delete(file._id);
      } catch {
        // Already deleted.
      }
    }
    await mongo.results.deleteMany({ userId: owner });
    await mongo.resultContexts.deleteMany({ userId: owner });
    await mongo.chapters.deleteMany({ _id: chapterId });
    await mongo.books.deleteMany({ _id: bookId });
    await app.close();
  }
});
