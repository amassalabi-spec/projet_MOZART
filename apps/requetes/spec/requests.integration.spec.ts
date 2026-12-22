import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import type { PoolClient } from "pg";
import { ContentChapterClient } from "../src/content-chapter.client";
import { DatabaseService } from "../src/database/database.service";
import { runMigrations } from "../src/database/migrate";
import { RequestsService } from "../src/requests.service";

const databaseAvailable = Boolean(
  process.env.REQUESTS_DATABASE_URL || process.env.REQUESTS_DB_HOST,
);

// Cette suite utilise les deux formats activés dans Docker Compose.
process.env.AUDIO_ENABLED = "true";

class RecordingContentClient extends ContentChapterClient {
  readonly calls: {
    bookId: string;
    chapterNumber: number;
    userId: string;
    requestId: string;
  }[] = [];

  failure: Error | null = null;

  override async requireAccess(
    bookId: string,
    chapterNumber: number,
    userId: string,
    requestId: string,
  ): Promise<void> {
    this.calls.push({ bookId, chapterNumber, userId, requestId });
    if (this.failure) throw this.failure;
  }
}

interface TestContext {
  database: DatabaseService;
  content: RecordingContentClient;
  requests: RequestsService;
  newUser(): string;
  createdRequestIds: string[];
}

async function withRequests(
  callback: (context: TestContext) => Promise<void>,
): Promise<void> {
  const database = new DatabaseService();
  await database.onModuleInit();
  await runMigrations();
  const content = new RecordingContentClient();
  const requests = new RequestsService(database, content);
  const userIds: string[] = [];

  try {
    await callback({
      database,
      content,
      requests,
      newUser() {
        const userId = randomUUID();
        userIds.push(userId);
        return userId;
      },
      createdRequestIds: [],
    });
  } finally {
    if (userIds.length > 0) {
      const requestRows = await database.query<{ id: string }>(
        "SELECT id FROM requests WHERE user_id = ANY($1::uuid[])",
        [userIds],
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
        [userIds],
      );
    }
    await database.onModuleDestroy();
  }
}

function requestBody(bookId: string, overrides: Record<string, unknown> = {}) {
  return {
    bookId,
    chapterNumber: 1,
    outputs: ["summary"],
    options: { language: "fr", summaryLength: "short" },
    ...overrides,
  };
}

test("creates request, tasks and outbox events atomically", {
  skip: !databaseAvailable,
}, async () => {
  await withRequests(async ({ database, content, requests, newUser }) => {
    const userId = newUser();
    const bookId = randomUUID();
    const correlationId = randomUUID();
    const created = await requests.createRequest(
      {
        userId,
        idempotencyKeyHeader: "create-key",
        requestId: correlationId,
      },
      requestBody(bookId, {
        chapterNumber: 3,
        outputs: ["summary", "audio"],
      }),
    );

    assert.equal(created.request.status, "pending");
    assert.deepEqual(created.request.outputs, [
      { type: "summary", status: "pending" },
      { type: "audio", status: "pending" },
    ]);
    assert.equal(created.location, `/api/v1/requetes/${created.request.requestId}`);
    assert.equal(content.calls.length, 1);
    assert.deepEqual(content.calls[0], {
      bookId,
      chapterNumber: 3,
      userId,
      requestId: correlationId,
    });

    const storedRequest = await database.query<{
      id: string;
      status: string;
      idempotency_key: string;
      correlation_id: string;
    }>(
      `SELECT id, status, idempotency_key, correlation_id
       FROM requests WHERE id = $1`,
      [created.request.requestId],
    );
    assert.equal(storedRequest.rowCount, 1);
    assert.equal(storedRequest.rows[0].status, "pending");
    assert.equal(storedRequest.rows[0].idempotency_key, "create-key");
    assert.equal(storedRequest.rows[0].correlation_id, correlationId);

    const tasks = await database.query<{
      task: string;
      status: string;
      position: number;
    }>(
      `SELECT task, status, position
       FROM request_tasks WHERE request_id = $1 ORDER BY position`,
      [created.request.requestId],
    );
    assert.deepEqual(tasks.rows, [
      { task: "summary", status: "pending", position: 0 },
      { task: "audio", status: "pending", position: 1 },
    ]);

    const outbox = await database.query<{
      id: string;
      topic: string;
      message_key: string;
      event: Record<string, unknown>;
    }>(
      `SELECT id, topic, message_key, event
       FROM outbox_events WHERE message_key = $1 ORDER BY created_at, id`,
      [created.request.requestId],
    );
    assert.equal(outbox.rowCount, 2);
    const eventIds = new Set<string>();
    const eventTasks = new Set<string>();
    for (const row of outbox.rows) {
      assert.equal(row.topic, "mozart.requetes.soumises");
      assert.equal(row.message_key, created.request.requestId);
      assert.equal(row.event.id, row.id);
      assert.equal(row.event.type, "requete.soumise");
      assert.equal(row.event.version, 1);
      assert.equal(row.event.source, "requetes");
      assert.equal(row.event.correlationId, correlationId);
      assert.equal(typeof row.event.time, "string");
      const data = row.event.data as Record<string, unknown>;
      assert.equal(data.requestId, created.request.requestId);
      assert.equal(data.userId, userId);
      assert.equal(data.bookId, bookId);
      assert.equal(data.chapterNumber, 3);
      assert.deepEqual(data.options, { language: "fr", summaryLength: "short" });
      eventIds.add(row.id);
      eventTasks.add(String(data.task));
    }
    assert.equal(eventIds.size, 2);
    assert.deepEqual([...eventTasks].sort(), ["audio", "summary"]);
  });
});

test("désactiver l'audio bloque les nouvelles demandes et préserve les renvois idempotents", {
  skip: !databaseAvailable,
}, async () => {
  await withRequests(async ({ requests, newUser, content }) => {
    const identity = { userId: newUser(), idempotencyKeyHeader: randomUUID(), requestId: randomUUID() };
    const body = requestBody(randomUUID(), { outputs: ["audio"] });
    const created = await requests.createRequest(identity, body);
    try {
      process.env.AUDIO_ENABLED = "false";
      const replay = await requests.createRequest(identity, body);
      assert.equal(replay.request.requestId, created.request.requestId);
      const next = { ...identity, idempotencyKeyHeader: randomUUID() };
      await assert.rejects(requests.createRequest(next, body), BadRequestException);
      assert.equal(content.calls.length, 1);
      assert.equal((await requests.createRequest(next, requestBody(body.bookId))).request.status, "pending");
    } finally {
      process.env.AUDIO_ENABLED = "true";
    }
  });
});

test("idempotency is owner-scoped and conflict-safe", {
  skip: !databaseAvailable,
}, async () => {
  await withRequests(async ({ database, content, requests, newUser }) => {
    const userId = newUser();
    const otherUserId = newUser();
    const bookId = randomUUID();
    const body = requestBody(bookId, { outputs: ["summary", "audio"] });

    const first = await requests.createRequest(
      { userId, idempotencyKeyHeader: "owner-key", requestId: randomUUID() },
      body,
    );
    const replay = await requests.createRequest(
      { userId, idempotencyKeyHeader: "owner-key", requestId: randomUUID() },
      {
        ...body,
        options: { summaryLength: "short", language: "fr" },
      },
    );
    assert.equal(replay.request.requestId, first.request.requestId);
    assert.equal(content.calls.length, 1);

    await assert.rejects(
      requests.createRequest(
        { userId, idempotencyKeyHeader: "owner-key", requestId: randomUUID() },
        requestBody(bookId, { chapterNumber: 2 }),
      ),
      (error: unknown) =>
        error instanceof ConflictException && error.getStatus() === 409,
    );
    assert.equal(content.calls.length, 1);

    const otherOwner = await requests.createRequest(
      { userId: otherUserId, idempotencyKeyHeader: "owner-key", requestId: randomUUID() },
      body,
    );
    assert.notEqual(otherOwner.request.requestId, first.request.requestId);
    assert.equal(content.calls.length, 2);

    const stored = await database.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM requests WHERE id = $1",
      [first.request.requestId],
    );
    assert.equal(stored.rows[0].count, "1");
    const outbox = await database.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM outbox_events WHERE message_key = $1",
      [first.request.requestId],
    );
    assert.equal(outbox.rows[0].count, "2");

    await assert.rejects(
      requests.createRequest(
        { userId, idempotencyKeyHeader: "   ", requestId: randomUUID() },
        body,
      ),
      (error: unknown) =>
        error instanceof Error && "getStatus" in error
        && (error as { getStatus(): number }).getStatus() === 400,
    );
  });
});

test("concurrent duplicates create a single request and outbox set", {
  skip: !databaseAvailable,
}, async () => {
  await withRequests(async ({ database, requests, newUser }) => {
    const userId = newUser();
    const bookId = randomUUID();
    const body = requestBody(bookId, { outputs: ["summary", "audio"] });
    const [first, second] = await Promise.all([
      requests.createRequest(
        { userId, idempotencyKeyHeader: "race-key", requestId: randomUUID() },
        body,
      ),
      requests.createRequest(
        { userId, idempotencyKeyHeader: "race-key", requestId: randomUUID() },
        body,
      ),
    ]);
    assert.equal(first.request.requestId, second.request.requestId);

    const counts = await database.query<{
      requests: string;
      tasks: string;
      outbox: string;
    }>(
      `SELECT
         (SELECT count(*)::text FROM requests WHERE user_id = $1) AS requests,
         (SELECT count(*)::text FROM request_tasks WHERE request_id = $2) AS tasks,
         (SELECT count(*)::text FROM outbox_events WHERE message_key = $2::text) AS outbox`,
      [userId, first.request.requestId],
    );
    assert.deepEqual(counts.rows[0], { requests: "1", tasks: "2", outbox: "2" });
  });
});

test("content verification failure prevents persistence", {
  skip: !databaseAvailable,
}, async () => {
  await withRequests(async ({ database, content, requests, newUser }) => {
    const userId = newUser();
    const bookId = randomUUID();
    content.failure = new NotFoundException("Book not found");
    await assert.rejects(
      requests.createRequest(
        { userId, idempotencyKeyHeader: "missing-book", requestId: randomUUID() },
        requestBody(bookId),
      ),
      (error: unknown) =>
        error instanceof NotFoundException && error.getStatus() === 404,
    );
    content.failure = new ServiceUnavailableException("content down");
    await assert.rejects(
      requests.createRequest(
        { userId, idempotencyKeyHeader: "content-down", requestId: randomUUID() },
        requestBody(bookId),
      ),
      (error: unknown) =>
        error instanceof ServiceUnavailableException && error.getStatus() === 503,
    );

    const counts = await database.query<{ requests: string; outbox: string }>(
      `SELECT
         (SELECT count(*)::text FROM requests WHERE user_id = $1) AS requests,
         (SELECT count(*)::text FROM outbox_events WHERE message_key IN (
           SELECT id::text FROM requests WHERE user_id = $1
         )) AS outbox`,
      [userId],
    );
    assert.deepEqual(counts.rows[0], { requests: "0", outbox: "0" });
  });
});

test("transactions roll back completely on failure", {
  skip: !databaseAvailable,
}, async () => {
  await withRequests(async ({ database, newUser }) => {
    const userId = newUser();
    const requestId = randomUUID();
    await assert.rejects(
      database.withTransaction(async (client: PoolClient) => {
        await client.query(
          `INSERT INTO requests (
             id, user_id, book_id, chapter_number, status, options,
             idempotency_key, request_fingerprint, correlation_id
           )
           VALUES ($1, $2, $3, 1, 'pending', '{}'::jsonb, 'rollback', 'fp', $4)`,
          [requestId, userId, randomUUID(), randomUUID()],
        );
        await client.query(
          `INSERT INTO request_tasks (request_id, task, status, position)
           VALUES ($1, 'summary', 'pending', 0)`,
          [requestId],
        );
        throw new Error("forced rollback");
      }),
      /forced rollback/,
    );
    const request = await database.query(
      "SELECT id FROM requests WHERE id = $1",
      [requestId],
    );
    const tasks = await database.query(
      "SELECT task FROM request_tasks WHERE request_id = $1",
      [requestId],
    );
    assert.equal(request.rowCount, 0);
    assert.equal(tasks.rowCount, 0);
  });
});

test("owners only see their requests and task transitions are monotonic", {
  skip: !databaseAvailable,
}, async () => {
  await withRequests(async ({ requests, newUser }) => {
    const ownerId = newUser();
    const otherId = newUser();
    const bookId = randomUUID();

    const partialRequest = await requests.createRequest(
      { userId: ownerId, idempotencyKeyHeader: "partial", requestId: randomUUID() },
      requestBody(bookId, { outputs: ["summary", "audio"] }),
    );
    const completedRequest = await requests.createRequest(
      { userId: ownerId, idempotencyKeyHeader: "completed", requestId: randomUUID() },
      requestBody(bookId, { outputs: ["summary", "audio"] }),
    );
    const failedRequest = await requests.createRequest(
      { userId: ownerId, idempotencyKeyHeader: "failed", requestId: randomUUID() },
      requestBody(bookId, { outputs: ["summary"] }),
    );
    const otherRequest = await requests.createRequest(
      { userId: otherId, idempotencyKeyHeader: "other", requestId: randomUUID() },
      requestBody(bookId),
    );

    await assert.rejects(
      requests.getRequest(partialRequest.request.requestId, otherId),
      (error: unknown) =>
        error instanceof NotFoundException && error.getStatus() === 404,
    );
    await assert.rejects(
      requests.getRequest("not-a-uuid", ownerId),
      (error: unknown) =>
        error instanceof NotFoundException && error.getStatus() === 404,
    );
    const ownerList = await requests.listRequests(ownerId);
    assert.deepEqual(
      new Set(ownerList.map((entry) => entry.requestId)),
      new Set([
        partialRequest.request.requestId,
        completedRequest.request.requestId,
        failedRequest.request.requestId,
      ]),
    );
    assert.equal(ownerList.some((entry) => entry.requestId === otherRequest.request.requestId), false);
    const otherList = await requests.listRequests(otherId);
    assert.deepEqual(
      otherList.map((entry) => entry.requestId),
      [otherRequest.request.requestId],
    );

    const requestId = partialRequest.request.requestId;
    const started = await requests.applyTaskStatusChange({
      requestId,
      task: "summary",
      status: "in_progress",
    });
    assert.equal(started?.status, "in_progress");
    assert.equal(started?.outputs[0].status, "in_progress");

    const resultId = randomUUID();
    const firstDone = await requests.applyTaskStatusChange({
      requestId,
      task: "summary",
      status: "completed",
      resultId,
    });
    assert.equal(firstDone?.status, "in_progress");
    assert.equal(firstDone?.outputs[0].status, "completed");
    assert.equal(firstDone?.outputs[0].resultId, resultId);

    const lateRegression = await requests.applyTaskStatusChange({
      requestId,
      task: "summary",
      status: "failed",
      errorCode: "LATE_ERROR",
    });
    assert.equal(lateRegression?.status, "in_progress");
    assert.equal(lateRegression?.outputs[0].status, "completed");
    assert.equal(lateRegression?.outputs[0].resultId, resultId);

    const partial = await requests.applyTaskStatusChange({
      requestId,
      task: "audio",
      status: "failed",
      errorCode: "TTS_TIMEOUT",
    });
    assert.equal(partial?.status, "partial");
    assert.equal(partial?.outputs[1].status, "failed");
    assert.equal(partial?.outputs[1].errorCode, "TTS_TIMEOUT");

    const lateCompletion = await requests.applyTaskStatusChange({
      requestId,
      task: "audio",
      status: "completed",
      resultId: randomUUID(),
    });
    assert.equal(lateCompletion?.status, "partial");
    assert.equal(lateCompletion?.outputs[1].status, "failed");

    const completedId = completedRequest.request.requestId;
    await requests.applyTaskStatusChange({ requestId: completedId, task: "summary", status: "completed", resultId: randomUUID() });
    const completed = await requests.applyTaskStatusChange({ requestId: completedId, task: "audio", status: "completed", resultId: randomUUID() });
    assert.equal(completed?.status, "completed");
    const terminalCounts = await requests.applyTaskStatusChange({ requestId: completedId, task: "audio", status: "in_progress" });
    assert.equal(terminalCounts?.status, "completed");
    assert.equal(terminalCounts?.outputs[1].status, "completed");

    const failedId = failedRequest.request.requestId;
    const failed = await requests.applyTaskStatusChange({ requestId: failedId, task: "summary", status: "failed", errorCode: "PROVIDER_ERROR" });
    assert.equal(failed?.status, "failed");
    const failedLate = await requests.applyTaskStatusChange({ requestId: failedId, task: "summary", status: "completed", resultId: randomUUID() });
    assert.equal(failedLate?.status, "failed");
    assert.equal(failedLate?.outputs[0].status, "failed");

    assert.equal(
      await requests.applyTaskStatusChange({ requestId: randomUUID(), task: "summary", status: "in_progress" }),
      null,
    );
    await assert.rejects(
      requests.applyTaskStatusChange({
        requestId,
        task: "audio",
        status: "completed",
      }),
      (error: unknown) => error instanceof UnprocessableEntityException,
    );
  });
});
