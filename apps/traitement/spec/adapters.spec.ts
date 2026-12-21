import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { loadWorkerConfig, parseRetryDelays } from "../src/config";
import { ContentClient } from "../src/content.client";
import { ProcessingError } from "../src/errors";
import {
  HttpSourceConnector,
  SourceConnectorRegistry,
  validateSourceWork,
} from "../src/source-connectors";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function assertProcessingError(
  promise: Promise<unknown>,
  errorCode: string,
  transient: boolean,
): Promise<void> {
  await assert.rejects(
    promise,
    (error: unknown) =>
      error instanceof ProcessingError
      && error.errorCode === errorCode
      && error.transient === transient,
  );
}

test("ContentClient calls internal routes with explicit timeouts and classifies HTTP failures", async () => {
  const calls: Array<{
    url: string;
    method?: string;
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal | null;
  }> = [];
  let responder: (url: string, init: RequestInit) => Promise<Response> = async () =>
    jsonResponse({});
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = Object.fromEntries(
      Object.entries((init?.headers ?? {}) as Record<string, string>),
    );
    calls.push({
      url: String(input),
      method: init?.method,
      headers,
      body: typeof init?.body === "string" ? init.body : undefined,
      signal: init?.signal,
    });
    return responder(String(input), init ?? {});
  }) as typeof fetch;

  const client = new ContentClient({
    baseUrl: "http://content:3000",
    serviceToken: "worker-token",
    timeoutMs: 3000,
    importTimeoutMs: 10_000,
  }, fetchImpl);

  const bookId = randomUUID();
  const chapterNumber = 2;
  const userId = randomUUID();
  const correlationId = randomUUID();
  responder = async () => jsonResponse({
    bookId,
    chapterNumber,
    title: "Chapitre",
    text: "Texte du chapitre.",
  });
  const chapter = await client.getChapter(bookId, chapterNumber, userId, correlationId);
  assert.equal(chapter.text, "Texte du chapitre.");
  assert.equal(
    calls[0].url,
    `http://content:3000/internal/books/${bookId}/chapters/${chapterNumber}`,
  );
  assert.equal(calls[0].headers["x-service-token"], "worker-token");
  assert.equal(calls[0].headers["x-request-id"], correlationId);
  assert.equal(calls[0].headers["x-user-id"], userId);
  assert.equal(calls[0].signal instanceof AbortSignal, true);

  const requestId = randomUUID();
  const resultId = randomUUID();
  responder = async () => jsonResponse({ cacheHit: true, resultId });
  const resolved = await client.resolveResult({
    requestId,
    userId,
    bookId,
    chapterNumber,
    task: "summary",
    options: { language: "fr" },
    processorVersion: "1.0.0",
  }, correlationId);
  assert.deepEqual(resolved, { cacheHit: true, resultId });
  assert.equal(calls[1].url, "http://content:3000/internal/results/cache/resolve");
  assert.equal(calls[1].method, "POST");
  assert.equal(JSON.parse(calls[1].body ?? "{}").processorVersion, "1.0.0");

  responder = async () => jsonResponse({ resultId });
  const stored = await client.storeResult(requestId, "audio", {
    userId,
    bookId,
    chapterNumber,
    kind: "audio",
    options: {},
    processorVersion: "1.0.0",
    audioBase64: "UklGRg==",
    mimeType: "audio/wav",
  }, correlationId);
  assert.equal(stored.resultId, resultId);
  assert.equal(
    calls[2].url,
    `http://content:3000/internal/results/${requestId}/audio`,
  );
  assert.equal(calls[2].method, "PUT");

  responder = async () => jsonResponse({ cacheHit: "yes" });
  await assertProcessingError(
    client.resolveResult({
      requestId,
      userId,
      bookId,
      chapterNumber,
      task: "summary",
      options: {},
      processorVersion: "1.0.0",
    }, correlationId),
    "INVALID_CONTENT_RESPONSE",
    false,
  );

  responder = async () => jsonResponse({ detail: "unavailable" }, 503);
  await assertProcessingError(
    client.getChapter(bookId, chapterNumber, userId, correlationId),
    "CONTENT_UNAVAILABLE",
    true,
  );
  responder = async () => jsonResponse({ detail: "missing" }, 404);
  await assertProcessingError(
    client.getChapter(bookId, chapterNumber, userId, correlationId),
    "CONTENT_NOT_FOUND",
    false,
  );
  responder = async () => jsonResponse({ detail: "conflict" }, 409);
  await assertProcessingError(
    client.storeResult(requestId, "summary", {
      userId,
      bookId,
      chapterNumber,
      kind: "summary",
      options: {},
      processorVersion: "1.0.0",
      text: "Test",
    }, correlationId),
    "CONTENT_CONFLICT",
    false,
  );
  responder = async () => {
    throw new DOMException("timed out", "TimeoutError");
  };
  await assertProcessingError(
    client.startImport(randomUUID(), correlationId),
    "CONTENT_UNAVAILABLE",
    true,
  );

  const importId = randomUUID();
  responder = async () => jsonResponse({ importId, status: "processing" });
  assert.equal((await client.startImport(importId, correlationId)).status, "processing");
  responder = async () => jsonResponse({ importId, userId, fileName: "livre.txt", content: "Texte" });
  const imported = await client.getImportContent(importId, correlationId);
  assert.equal(imported.userId, userId);
  responder = async () => jsonResponse({ importId, status: "completed" });
  assert.equal((await client.completeImport(importId, {}, correlationId)).status, "completed");
  responder = async () => jsonResponse({ importId, status: "failed" });
  assert.equal((await client.failImport(importId, "TEST_ERROR", correlationId)).status, "failed");
  assert.deepEqual(JSON.parse(calls.at(-1)!.body ?? "{}"), { errorCode: "TEST_ERROR" });
});

test("HttpSourceConnector validates configured source responses and classifies access errors", async () => {
  const calls: Array<{ url: string; headers: Record<string, string>; signal?: AbortSignal | null }> = [];
  let responder: () => Promise<Response> = async () => jsonResponse({});
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      headers: Object.fromEntries(
        Object.entries((init?.headers ?? {}) as Record<string, string>),
      ),
      signal: init?.signal,
    });
    return responder();
  }) as typeof fetch;
  const connector = new HttpSourceConnector(
    "configured-source",
    { baseUrl: "http://source:8080", token: "source-token", timeoutMs: 1500 },
    10_000,
    fetchImpl,
  );
  const correlationId = randomUUID();

  responder = async () => jsonResponse({
    title: "Œuvre",
    chapters: [{ chapterNumber: 1, title: "Chapitre I", text: "Texte public." }],
  });
  const work = await connector.fetchWork("work id/1", correlationId);
  assert.equal(work.title, "Œuvre");
  assert.equal(work.chapters[0].chapterNumber, 1);
  assert.equal(calls[0].url, "http://source:8080/works/work%20id%2F1");
  assert.equal(calls[0].headers.authorization, "Bearer source-token");
  assert.equal(calls[0].headers["x-request-id"], correlationId);
  assert.equal(calls[0].signal instanceof AbortSignal, true);

  responder = async () => jsonResponse({ detail: "missing" }, 404);
  await assertProcessingError(
    connector.fetchWork("missing", correlationId),
    "SOURCE_NOT_FOUND",
    false,
  );
  responder = async () => jsonResponse({ detail: "down" }, 503);
  await assertProcessingError(
    connector.fetchWork("work", correlationId),
    "SOURCE_UNAVAILABLE",
    true,
  );
  responder = async () => jsonResponse({ detail: "rejected" }, 400);
  await assertProcessingError(
    connector.fetchWork("work", correlationId),
    "SOURCE_REJECTED",
    false,
  );
  responder = async () => new Response("not-json", { status: 200 });
  await assertProcessingError(
    connector.fetchWork("work", correlationId),
    "INVALID_SOURCE_DATA",
    false,
  );
  responder = async () => {
    throw new TypeError("network down");
  };
  await assertProcessingError(
    connector.fetchWork("work", correlationId),
    "SOURCE_UNAVAILABLE",
    true,
  );

  assert.throws(
    () => validateSourceWork({ title: "Test", chapters: [] }),
    (error: unknown) => error instanceof ProcessingError && error.errorCode === "INVALID_SOURCE_DATA",
  );
  assert.throws(
    () => validateSourceWork({
      title: "Test",
      chapters: [{ chapterNumber: 2, title: "Mauvais", text: "Texte" }],
    }),
    (error: unknown) => error instanceof ProcessingError && error.errorCode === "INVALID_SOURCE_DATA",
  );

  const registry = new SourceConnectorRegistry({
    "source-a": { baseUrl: "http://source-a:8080/" },
  }, 10_000, fetchImpl);
  assert.notEqual(registry.get("source-a"), null);
  assert.equal(registry.get("missing"), null);
});

test("worker configuration validates retries, source connectors and service tokens", () => {
  assert.deepEqual(parseRetryDelays(undefined), [2000, 4000, 8000]);
  assert.deepEqual(parseRetryDelays("0, 10, 20"), [0, 10, 20]);
  assert.throws(() => parseRetryDelays("2000,-1"));
  assert.throws(() => parseRetryDelays("abc"));

  assert.throws(
    () => loadWorkerConfig({}),
    (error: unknown) => error instanceof Error && /SERVICE_TOKEN/.test(error.message),
  );
  const config = loadWorkerConfig({
    WORKER_SERVICE_TOKEN: "worker-token",
    CONTENT_INTERNAL_URL: "http://contenu:3000/",
    KAFKA_BROKERS: "kafka:9092,kafka2:9092",
    SOURCE_CONNECTORS: JSON.stringify({
      "source-a": { baseUrl: "http://source-a:8080/", timeoutMs: 2500 },
    }),
    AUDIO_ENABLED: "false",
    RETRY_DELAYS_MS: "1,2,3",
  });
  assert.equal(config.contentServiceToken, "worker-token");
  assert.equal(config.contentInternalUrl, "http://contenu:3000");
  assert.deepEqual(config.kafkaBrokers, ["kafka:9092", "kafka2:9092"]);
  assert.equal(config.audioEnabled, false);
  assert.equal(loadWorkerConfig({
    WORKER_SERVICE_TOKEN: "worker-token",
  }).audioEnabled, false);
  assert.equal(loadWorkerConfig({
    WORKER_SERVICE_TOKEN: "worker-token",
    AUDIO_ENABLED: "true",
  }).audioEnabled, true);
  assert.deepEqual(config.retryDelaysMs, [1, 2, 3]);
  assert.equal(config.sourceConnectors["source-a"].baseUrl, "http://source-a:8080");
  assert.equal(config.sourceConnectors["source-a"].timeoutMs, 2500);
  assert.throws(
    () => loadWorkerConfig({
      WORKER_SERVICE_TOKEN: "worker-token",
      SOURCE_CONNECTORS: "{bad-json",
    }),
    (error: unknown) => error instanceof Error && /SOURCE_CONNECTORS/.test(error.message),
  );
  assert.throws(
    () => loadWorkerConfig({
      WORKER_SERVICE_TOKEN: "worker-token",
      SOURCE_CONNECTORS: JSON.stringify({ bad: { baseUrl: "file:///tmp/source" } }),
    }),
    (error: unknown) => error instanceof Error && /http or https/.test(error.message),
  );
});
