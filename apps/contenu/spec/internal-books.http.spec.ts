import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import "reflect-metadata";
import express from "express";
import { NestFactory } from "@nestjs/core";
import type { INestApplication } from "@nestjs/common";
import { AppModule } from "../src/app.module";
import { ProblemDetailsFilter } from "../src/http-errors.filter";
import { MongoService } from "../src/mongo.service";

const mongoAvailable = Boolean(process.env.MONGO_CONTENT_URI);

test("internal chapter API authenticates services and scopes private books to their owner", {
  skip: !mongoAvailable,
}, async () => {
  const requestsToken = "requests-content-test-token";
  const workerToken = "worker-content-test-token";
  const gatewayToken = "gateway-content-test-token";
  process.env.REQUESTS_SERVICE_TOKEN = requestsToken;
  process.env.WORKER_SERVICE_TOKEN = workerToken;
  process.env.GATEWAY_SERVICE_TOKEN = gatewayToken;

  const app: INestApplication = await NestFactory.create(AppModule, { bodyParser: false });
  app.use(express.json({ limit: "1mb" }));
  app.useGlobalFilters(new ProblemDetailsFilter());
  await app.init();
  const mongo = app.get(MongoService);
  const ownerId = randomUUID();
  const otherId = randomUUID();
  const privateBookId = randomUUID();
  const publicBookId = randomUUID();

  try {
    await mongo.books.insertMany([
      {
        _id: privateBookId,
        title: "Livre privé",
        visibility: "private",
        ownerUserId: ownerId,
        chapterCount: 1,
        contentVersion: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        _id: publicBookId,
        title: "Livre public",
        visibility: "public",
        chapterCount: 1,
        contentVersion: 1,
        sourceId: "source",
        sourceWorkId: "work",
        licenseId: "license",
        attribution: "Attribution",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    await mongo.chapters.insertMany([
      {
        _id: randomUUID(),
        bookId: privateBookId,
        chapterNumber: 1,
        title: "Chapitre privé",
        text: "Texte privé",
        createdAt: new Date(),
      },
      {
        _id: randomUUID(),
        bookId: publicBookId,
        chapterNumber: 1,
        title: "Chapitre public",
        text: "Texte public",
        createdAt: new Date(),
      },
    ]);

    await app.listen(0, "127.0.0.1");
    const address = app.getHttpServer().address();
    const port = typeof address === "object" && address ? address.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    const ownerResponse = await fetch(
      `${baseUrl}/internal/books/${privateBookId}/chapters/1`,
      {
        headers: {
          "x-service-token": requestsToken,
          "x-user-id": ownerId,
        },
      },
    );
    assert.equal(ownerResponse.status, 200);
    const chapter = await ownerResponse.json() as { text: string; chapterNumber: number };
    assert.equal(chapter.chapterNumber, 1);
    assert.equal(chapter.text, "Texte privé");

    const crossOwner = await fetch(
      `${baseUrl}/internal/books/${privateBookId}/chapters/1`,
      {
        headers: {
          "x-service-token": requestsToken,
          "x-user-id": otherId,
        },
      },
    );
    assert.equal(crossOwner.status, 404);

    const anonymousPublic = await fetch(
      `${baseUrl}/internal/books/${publicBookId}/chapters/1`,
      {
        headers: { "x-service-token": workerToken },
      },
    );
    assert.equal(anonymousPublic.status, 200);

    const forbiddenService = await fetch(
      `${baseUrl}/internal/books/${publicBookId}/chapters/1`,
      {
        headers: {
          "x-service-token": gatewayToken,
          "x-user-id": ownerId,
        },
      },
    );
    assert.equal(forbiddenService.status, 401);

    const missingToken = await fetch(
      `${baseUrl}/internal/books/${publicBookId}/chapters/1`,
    );
    assert.equal(missingToken.status, 401);

    const badChapter = await fetch(
      `${baseUrl}/internal/books/${publicBookId}/chapters/abc`,
      {
        headers: { "x-service-token": requestsToken },
      },
    );
    assert.equal(badChapter.status, 400);

    const missingChapter = await fetch(
      `${baseUrl}/internal/books/${publicBookId}/chapters/9`,
      {
        headers: { "x-service-token": requestsToken },
      },
    );
    assert.equal(missingChapter.status, 404);
  } finally {
    await mongo.chapters.deleteMany({ bookId: { $in: [privateBookId, publicBookId] } });
    await mongo.books.deleteMany({ _id: { $in: [privateBookId, publicBookId] } });
    await app.close();
  }
});
