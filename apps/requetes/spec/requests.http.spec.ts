import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import test from "node:test";
import "reflect-metadata";
import express from "express";
import type { NextFunction, Response } from "express";
import { NestFactory } from "@nestjs/core";
import type { INestApplication } from "@nestjs/common";
import { AppModule } from "../src/app.module";
import { DatabaseService } from "../src/database/database.service";
import { runMigrations } from "../src/database/migrate";
import { ProblemDetailsFilter } from "../src/http-errors.filter";
import type { MozartRequest } from "../src/identity.guards";

const databaseAvailable = Boolean(
  process.env.REQUESTS_DATABASE_URL || process.env.REQUESTS_DB_HOST,
);

const gatewayToken = "gateway-http-test-token";

function listen(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("Server address unavailable"));
        return;
      }
      resolve(address.port);
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

test("HTTP requests enforce identity, acceptance headers, privacy and Problem Details", {
  skip: !databaseAvailable,
}, async () => {
  process.env.GATEWAY_SERVICE_TOKEN = gatewayToken;
  const contentCalls: {
    url: string;
    token: string | undefined;
    userId: string | undefined;
    requestId: string | undefined;
  }[] = [];
  const contentServer = createServer((request, response) => {
    contentCalls.push({
      url: request.url ?? "",
      token: request.headers["x-service-token"] as string | undefined,
      userId: request.headers["x-user-id"] as string | undefined,
      requestId: request.headers["x-request-id"] as string | undefined,
    });
    if (request.url?.endsWith("/chapters/99")) {
      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ message: "Chapter not found" }));
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({
      bookId: "book",
      chapterNumber: 1,
      title: "Chapitre",
      text: "Texte",
    }));
  });
  const contentPort = await listen(contentServer);
  process.env.CONTENT_INTERNAL_URL = `http://127.0.0.1:${contentPort}`;
  process.env.CONTENT_SERVICE_TOKEN = "requests-http-test-token";

  await runMigrations();
  const app: INestApplication = await NestFactory.create(AppModule, { bodyParser: false });
  app.use(express.json({ limit: "1mb" }));
  app.use((request: MozartRequest, response: Response, next: NextFunction) => {
    const incoming = request.header("x-request-id");
    request.requestId = incoming && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(incoming)
      ? incoming
      : randomUUID();
    response.setHeader("X-Request-Id", request.requestId);
    next();
  });
  app.useGlobalFilters(new ProblemDetailsFilter());
  await app.listen(0, "127.0.0.1");
  const address = app.getHttpServer().address();
  const port = typeof address === "object" && address ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  const ownerId = randomUUID();
  const otherId = randomUUID();
  const bookId = randomUUID();
  const database = app.get(DatabaseService);

  try {
    const unauthenticated = await fetch(`${baseUrl}/api/v1/requetes`);
    assert.equal(unauthenticated.status, 401);
    assert.match(unauthenticated.headers.get("content-type") ?? "", /^application\/problem\+json/);

    const body = JSON.stringify({
      bookId,
      chapterNumber: 1,
      outputs: ["summary"],
      options: { language: "fr" },
    });
    const missingKey = await fetch(`${baseUrl}/api/v1/requetes`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-service-token": gatewayToken,
        "x-user-id": ownerId,
      },
      body,
    });
    assert.equal(missingKey.status, 400);
    assert.match(missingKey.headers.get("content-type") ?? "", /^application\/problem\+json/);

    const correlationId = randomUUID();
    const createResponse = await fetch(`${baseUrl}/api/v1/requetes`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-service-token": gatewayToken,
        "x-user-id": ownerId,
        "idempotency-key": "http-key",
        "x-request-id": correlationId,
      },
      body,
    });
    assert.equal(createResponse.status, 202);
    assert.equal(createResponse.headers.get("x-request-id"), correlationId);
    const created = await createResponse.json() as {
      requestId: string;
      status: string;
      outputs: { type: string; status: string }[];
    };
    assert.equal(createResponse.headers.get("location"), `/api/v1/requetes/${created.requestId}`);
    assert.equal(created.status, "pending");
    assert.deepEqual(created.outputs, [{ type: "summary", status: "pending" }]);
    assert.equal(contentCalls.length, 1);
    assert.equal(contentCalls[0].token, "requests-http-test-token");
    assert.equal(contentCalls[0].userId, ownerId);
    assert.equal(contentCalls[0].requestId, correlationId);
    assert.match(contentCalls[0].url ?? "", new RegExp(`/internal/books/${bookId}/chapters/1$`));

    const ownResponse = await fetch(`${baseUrl}/api/v1/requetes/${created.requestId}`, {
      headers: {
        "x-service-token": gatewayToken,
        "x-user-id": ownerId,
      },
    });
    assert.equal(ownResponse.status, 200);
    const ownBody = await ownResponse.json() as { requestId: string; status: string };
    assert.equal(ownBody.requestId, created.requestId);
    assert.equal(ownBody.status, "pending");

    const crossResponse = await fetch(`${baseUrl}/api/v1/requetes/${created.requestId}`, {
      headers: {
        "x-service-token": gatewayToken,
        "x-user-id": otherId,
      },
    });
    assert.equal(crossResponse.status, 404);
    assert.match(crossResponse.headers.get("content-type") ?? "", /^application\/problem\+json/);
    const crossBody = await crossResponse.json() as { status: number; requestId: string };
    assert.equal(crossBody.status, 404);
    assert.ok(crossBody.requestId);

    const listOther = await fetch(`${baseUrl}/api/v1/requetes`, {
      headers: {
        "x-service-token": gatewayToken,
        "x-user-id": otherId,
      },
    });
    assert.equal(listOther.status, 200);
    assert.deepEqual(await listOther.json(), []);

    const missingChapterResponse = await fetch(`${baseUrl}/api/v1/requetes`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-service-token": gatewayToken,
        "x-user-id": ownerId,
        "idempotency-key": "missing-chapter",
      },
      body: JSON.stringify({
        bookId,
        chapterNumber: 99,
        outputs: ["summary"],
      }),
    });
    assert.equal(missingChapterResponse.status, 404);
    assert.match(missingChapterResponse.headers.get("content-type") ?? "", /^application\/problem\+json/);
  } finally {
    const requestRows = await database.query<{ id: string }>(
      "SELECT id FROM requests WHERE user_id = ANY($1::uuid[])",
      [[ownerId, otherId]],
    );
    const requestIds = requestRows.rows.map((row) => row.id);
    if (requestIds.length > 0) {
      await database.query(
        "DELETE FROM outbox_events WHERE message_key = ANY($1::text[])",
        [requestIds],
      );
    }
    await database.query(
      "DELETE FROM requests WHERE user_id = ANY($1::uuid[])",
      [[ownerId, otherId]],
    );
    await app.close();
    await closeServer(contentServer);
    delete process.env.CONTENT_INTERNAL_URL;
    delete process.env.CONTENT_SERVICE_TOKEN;
  }
});

