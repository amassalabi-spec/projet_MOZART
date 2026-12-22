import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { ProcessorConfig } from "../src/config";
import type { ContentClientContract } from "../src/content.client";
import { permanentError, transientError } from "../src/errors";
import {
  TOPICS,
  type PrivateImportRequestedEvent,
  type RequestSubmittedEvent,
  type SourceImportRequestedEvent,
} from "../src/event-validation";
import { MessageProcessor } from "../src/processor";
import type { EventPublisher } from "../src/publisher";
import type {
  SourceConnector,
  SourceConnectorProvider,
} from "../src/source-connectors";
import { generateSummary } from "../src/summary";
import type {
  ChapterContent,
  ImportContent,
  ResolveResultInput,
  ResultTask,
  SourceWork,
  StoreResultInput,
} from "../src/types";
import { finalizeWav } from "../src/wav";

function testWav() {
  const wav = Buffer.alloc(48);
  wav.write("RIFF");
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(22050, 24);
  wav.writeUInt32LE(44100, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  return wav;
}

interface PublishedEvent {
  topic: string;
  key: string;
  value: Record<string, unknown>;
}

class FakePublisher implements EventPublisher {
  events: PublishedEvent[] = [];
  failTopic?: string;
  failError: unknown = transientError("KAFKA_UNAVAILABLE", "Kafka is down");

  async publish(topic: string, key: string, value: Record<string, unknown>): Promise<void> {
    if (this.failTopic === topic) throw this.failError;
    this.events.push({ topic, key, value });
  }
}

class FakeContent implements ContentClientContract {
  chapter: ChapterContent = {
    bookId: randomUUID(),
    chapterNumber: 1,
    title: "Chapitre",
    text: "Première phrase. Deuxième phrase. Troisième phrase.",
  };
  failures: Record<string, unknown[]> = {};
  calls: Record<string, unknown[][]> = {};
  resolveQueue: Array<{ cacheHit: boolean; resultId?: string }> = [];
  stored = new Map<string, string>();
  storeCalls: Array<{ requestId: string; task: ResultTask; input: StoreResultInput }> = [];
  importEntries = new Map<string, { status: string; content?: ImportContent }>();
  completeBodies: Array<Record<string, unknown>> = [];
  failedImports: Array<{ importId: string; errorCode: string }> = [];
  private sequence = 0;

  private record(method: string, args: unknown[]): void {
    this.calls[method] ??= [];
    this.calls[method].push(args);
    const queue = this.failures[method];
    if (queue && queue.length > 0) throw queue.shift();
  }

  async getChapter(
    bookId: string,
    chapterNumber: number,
    userId: string,
    correlationId: string,
  ): Promise<ChapterContent> {
    this.record("getChapter", [bookId, chapterNumber, userId, correlationId]);
    return { ...this.chapter, bookId, chapterNumber };
  }

  async resolveResult(
    input: ResolveResultInput,
    correlationId: string,
  ): Promise<{ cacheHit: boolean; resultId?: string }> {
    this.record("resolveResult", [input, correlationId]);
    const existing = this.stored.get(`${input.requestId}:${input.task}`);
    if (existing) return { cacheHit: true, resultId: existing };
    if (this.resolveQueue.length > 0) return this.resolveQueue.shift()!;
    return { cacheHit: false };
  }

  async storeResult(
    requestId: string,
    task: ResultTask,
    input: StoreResultInput,
    correlationId: string,
  ): Promise<{ resultId: string }> {
    this.record("storeResult", [requestId, task, input, correlationId]);
    this.storeCalls.push({ requestId, task, input });
    const key = `${requestId}:${task}`;
    const existing = this.stored.get(key);
    if (existing) return { resultId: existing };
    const resultId = randomUUID();
    this.stored.set(key, resultId);
    return { resultId };
  }

  async startImport(importId: string, correlationId: string): Promise<{ status: string }> {
    this.record("startImport", [importId, correlationId]);
    let entry = this.importEntries.get(importId);
    if (!entry) {
      entry = { status: "pending" };
      this.importEntries.set(importId, entry);
    }
    if (entry.status !== "completed" && entry.status !== "failed") {
      entry.status = "processing";
    }
    return { status: entry.status };
  }

  async getImportContent(importId: string, correlationId: string): Promise<ImportContent> {
    this.record("getImportContent", [importId, correlationId]);
    const entry = this.importEntries.get(importId);
    if (!entry?.content) throw permanentError("CONTENT_NOT_FOUND", "Import content not found");
    return entry.content;
  }

  async completeImport(
    importId: string,
    body: { title?: string; chapters?: unknown },
    correlationId: string,
  ): Promise<{ status: string }> {
    this.record("completeImport", [importId, body, correlationId]);
    const entry = this.importEntries.get(importId) ?? { status: "pending" };
    this.importEntries.set(importId, entry);
    if (entry.status !== "completed") {
      this.completeBodies.push(body);
      entry.status = "completed";
    }
    return { status: "completed" };
  }

  async failImport(
    importId: string,
    errorCode: string,
    correlationId: string,
  ): Promise<{ status: string }> {
    this.record("failImport", [importId, errorCode, correlationId]);
    this.failedImports.push({ importId, errorCode });
    this.importEntries.set(importId, { status: "failed" });
    return { status: "failed" };
  }
}

class FakeConnector implements SourceConnector {
  calls: Array<{ sourceWorkId: string; correlationId: string }> = [];
  failures: unknown[] = [];

  constructor(private readonly work: SourceWork) {}

  async fetchWork(sourceWorkId: string, correlationId: string): Promise<SourceWork> {
    this.calls.push({ sourceWorkId, correlationId });
    if (this.failures.length > 0) throw this.failures.shift();
    return this.work;
  }
}

class FakeSources implements SourceConnectorProvider {
  connectors = new Map<string, SourceConnector>();

  get(sourceId: string): SourceConnector | null {
    return this.connectors.get(sourceId) ?? null;
  }
}

function setup(config: Partial<ProcessorConfig> = {}) {
  const content = new FakeContent();
  const publisher = new FakePublisher();
  const sources = new FakeSources();
  const sleeps: number[] = [];
  const processor = new MessageProcessor({
    synthesize: async () => finalizeWav(testWav()),
    content,
    publisher,
    sources,
    config: {
      processorVersion: "1.0.0",
      audioEnabled: true,
      retryDelaysMs: [2000, 4000, 8000],
      ...config,
    },
    sleep: async (milliseconds) => {
      sleeps.push(milliseconds);
    },
    now: () => new Date("2026-01-01T00:00:00.000Z"),
    uuid: () => randomUUID(),
  });
  return { processor, content, publisher, sources, sleeps };
}

function requestEvent(
  data: Partial<RequestSubmittedEvent["data"]> = {},
): RequestSubmittedEvent {
  return {
    id: randomUUID(),
    type: "requete.soumise",
    version: 1,
    source: "requetes",
    time: new Date().toISOString(),
    correlationId: randomUUID(),
    data: {
      requestId: randomUUID(),
      userId: randomUUID(),
      bookId: randomUUID(),
      chapterNumber: 1,
      task: "summary",
      options: { language: "fr" },
      ...data,
    },
  };
}

function sourceEvent(importId = randomUUID()): SourceImportRequestedEvent {
  return {
    id: randomUUID(),
    type: "contenu.import_source_demande",
    version: 2,
    source: "contenu",
    time: new Date().toISOString(),
    correlationId: randomUUID(),
    data: {
      importId,
      bookId: randomUUID(),
      sourceId: "test-source",
      sourceWorkId: `work-${randomUUID()}`,
    },
  };
}

function privateEvent(importId = randomUUID(), userId = randomUUID()): PrivateImportRequestedEvent {
  return {
    id: randomUUID(),
    type: "contenu.import_prive_demande",
    version: 2,
    source: "contenu",
    time: new Date().toISOString(),
    correlationId: randomUUID(),
    data: {
      importId,
      bookId: randomUUID(),
      userId,
      contentRef: randomUUID(),
    },
  };
}

function statusEvents(publisher: FakePublisher): PublishedEvent[] {
  return publisher.events.filter((event) => event.topic === TOPICS.statuses);
}

function dlqEvents(publisher: FakePublisher): PublishedEvent[] {
  return publisher.events.filter((event) => event.topic.endsWith(".dlq"));
}

test("summary requests resolve, read, store and publish monotonic statuses", async () => {
  const { processor, content, publisher, sleeps } = setup();
  const event = requestEvent({ options: { language: "fr", summaryLength: "short" } });

  const outcome = await processor.process(JSON.stringify(event), TOPICS.requests);
  assert.deepEqual(outcome, { outcome: "processed", attempts: 1 });
  assert.deepEqual(sleeps, []);
  assert.equal(content.calls.resolveResult.length, 1);
  assert.deepEqual(content.calls.resolveResult[0][0], {
    requestId: event.data.requestId,
    userId: event.data.userId,
    bookId: event.data.bookId,
    chapterNumber: 1,
    task: "summary",
    options: event.data.options,
    processorVersion: "1.0.0",
  });
  assert.equal(content.calls.getChapter.length, 1);
  assert.equal(content.calls.getChapter[0][2], event.data.userId);
  assert.equal(content.calls.storeResult.length, 1);
  const payload = content.storeCalls[0].input;
  assert.equal(payload.kind, "summary");
  assert.equal(typeof payload.text, "string");
  assert.equal((payload.text as string).length > 0, true);
  assert.equal(payload.processorVersion, "1.0.0");
  assert.equal(payload.bookId, event.data.bookId);
  assert.equal(payload.chapterNumber, 1);

  const statuses = statusEvents(publisher);
  assert.deepEqual(
    statuses.map((entry) => (entry.value.data as { status: string }).status),
    ["in_progress", "completed"],
  );
  assert.equal(statuses[0].key, event.data.requestId);
  assert.equal((statuses[1].value.data as { resultId: string }).resultId, content.stored.values().next().value);
  assert.equal(statuses[0].value.source, "traitement");
  assert.equal(statuses[0].value.correlationId, event.correlationId);
  assert.equal(dlqEvents(publisher).length, 0);
});

test("cache hits skip chapter reads and generation while preserving the request result id", async () => {
  const { processor, content, publisher } = setup();
  const event = requestEvent();
  const cachedResultId = randomUUID();
  content.resolveQueue.push({ cacheHit: true, resultId: cachedResultId });

  const outcome = await processor.process(JSON.stringify(event), TOPICS.requests);
  assert.deepEqual(outcome, { outcome: "processed", attempts: 1 });
  assert.equal(content.calls.getChapter, undefined);
  assert.equal(content.calls.storeResult, undefined);
  const statuses = statusEvents(publisher);
  assert.equal((statuses[1].value.data as { resultId: string }).resultId, cachedResultId);
});

test("audio requests generate validated WAV bytes when enabled and fail permanently when disabled", async () => {
  const enabled = setup();
  const audioEvent = requestEvent({ task: "audio", options: { speed: 1 } });
  const outcome = await enabled.processor.process(JSON.stringify(audioEvent), TOPICS.requests);
  assert.deepEqual(outcome, { outcome: "processed", attempts: 1 });
  const payload = enabled.content.storeCalls[0].input;
  assert.equal(payload.kind, "audio");
  assert.equal(payload.mimeType, "audio/wav");
  const decoded = Buffer.from(String(payload.audioBase64), "base64");
  assert.equal(decoded.toString("ascii", 0, 4), "RIFF");
  assert.equal(decoded.toString("ascii", 8, 12), "WAVE");
  assert.equal(decoded.length > 44, true);

  const disabled = setup({ audioEnabled: false });
  const disabledEvent = requestEvent({ task: "audio" });
  const disabledOutcome = await disabled.processor.process(
    JSON.stringify(disabledEvent),
    TOPICS.requests,
  );
  assert.equal(disabledOutcome.outcome, "dead_letter");
  assert.equal(disabledOutcome.errorCode, "AUDIO_DISABLED");
  assert.equal(disabled.content.calls.resolveResult, undefined);
  assert.equal(dlqEvents(disabled.publisher).length, 1);
  const statuses = statusEvents(disabled.publisher);
  assert.equal(statuses.length, 1);
  assert.equal((statuses[0].value.data as { status: string }).status, "failed");
  assert.equal((statuses[0].value.data as { errorCode: string }).errorCode, "AUDIO_DISABLED");
});

test("unsupported tasks go directly to the DLQ with a failed status and no retry", async () => {
  const { processor, content, publisher, sleeps } = setup();
  const event = requestEvent({ task: "translation" });
  const outcome = await processor.process(JSON.stringify(event), TOPICS.requests);
  assert.equal(outcome.outcome, "dead_letter");
  assert.equal(outcome.attempts, 1);
  assert.equal(outcome.errorCode, "UNSUPPORTED_TASK");
  assert.deepEqual(sleeps, []);
  assert.equal(content.calls.resolveResult, undefined);
  const dlq = dlqEvents(publisher)[0];
  assert.equal(dlq.topic, `${TOPICS.requests}.dlq`);
  assert.equal(dlq.key, event.data.requestId);
  assert.equal(dlq.value.type, "requete.soumise");
  assert.equal((dlq.value.data as { requestId: string }).requestId, event.data.requestId);
  assert.equal(dlq.value.consumer, "traitement");
  assert.equal(dlq.value.attempts, 1);
  assert.equal(dlq.value.errorCode, "UNSUPPORTED_TASK");
  assert.equal(typeof dlq.value.failedAt, "string");
  assert.equal(statusEvents(publisher).length, 1);
});

test("transient failures retry exactly three times with 2, 4 and 8 second delays", async () => {
  const recovering = setup();
  recovering.content.failures.getChapter = [
    transientError("CONTENT_UNAVAILABLE", "first failure"),
    transientError("CONTENT_UNAVAILABLE", "second failure"),
  ];
  const recoverEvent = requestEvent();
  const recovered = await recovering.processor.process(
    JSON.stringify(recoverEvent),
    TOPICS.requests,
  );
  assert.deepEqual(recovered, { outcome: "processed", attempts: 3 });
  assert.deepEqual(recovering.sleeps, [2000, 4000]);
  assert.equal(dlqEvents(recovering.publisher).length, 0);
  assert.equal(statusEvents(recovering.publisher).length, 4);

  const exhausted = setup();
  exhausted.content.failures.getChapter = [
    transientError("CONTENT_UNAVAILABLE", "down"),
    transientError("CONTENT_UNAVAILABLE", "down"),
    transientError("CONTENT_UNAVAILABLE", "down"),
    transientError("CONTENT_UNAVAILABLE", "down"),
  ];
  const exhaustedEvent = requestEvent();
  const dead = await exhausted.processor.process(
    JSON.stringify(exhaustedEvent),
    TOPICS.requests,
  );
  assert.deepEqual(dead, {
    outcome: "dead_letter",
    attempts: 4,
    errorCode: "CONTENT_UNAVAILABLE",
  });
  assert.deepEqual(exhausted.sleeps, [2000, 4000, 8000]);
  assert.equal(exhausted.content.calls.getChapter.length, 4);
  const dlq = dlqEvents(exhausted.publisher)[0];
  assert.equal(dlq.value.attempts, 4);
  const failedStatus = statusEvents(exhausted.publisher).at(-1)!;
  assert.equal((failedStatus.value.data as { status: string }).status, "failed");
  assert.equal((failedStatus.value.data as { errorCode: string }).errorCode, "CONTENT_UNAVAILABLE");
  const dlqIndex = exhausted.publisher.events.findIndex((entry) => entry.topic.endsWith(".dlq"));
  const failedIndex = exhausted.publisher.events.findIndex(
    (entry) => entry.topic === TOPICS.statuses
      && (entry.value.data as { status: string }).status === "failed",
  );
  assert.equal(dlqIndex < failedIndex, true);
});

test("permanent failures are not retried and DLQ publication is confirmed before failure side effects", async () => {
  const permanent = setup();
  permanent.content.failures.resolveResult = [
    permanentError("CONTENT_NOT_FOUND", "missing chapter"),
  ];
  const event = requestEvent();
  const outcome = await permanent.processor.process(JSON.stringify(event), TOPICS.requests);
  assert.equal(outcome.outcome, "dead_letter");
  assert.equal(outcome.attempts, 1);
  assert.deepEqual(permanent.sleeps, []);
  assert.equal(permanent.content.calls.getChapter, undefined);

  const dlqFailure = setup();
  dlqFailure.content.failures.resolveResult = [
    permanentError("CONTENT_NOT_FOUND", "missing chapter"),
  ];
  dlqFailure.publisher.failTopic = `${TOPICS.requests}.dlq`;
  await assert.rejects(
    dlqFailure.processor.process(JSON.stringify(event), TOPICS.requests),
    (error: unknown) => error instanceof Error && /Kafka is down/.test(error.message),
  );
  const failedStatuses = statusEvents(dlqFailure.publisher)
    .filter((entry) => (entry.value.data as { status: string }).status === "failed");
  assert.equal(failedStatuses.length, 0);
  assert.equal(dlqEvents(dlqFailure.publisher).length, 0);
});

test("invalid events and wrong topics are dead-lettered without side effects", async () => {
  const { processor, content, publisher } = setup();
  const invalid = await processor.process("{not-json", TOPICS.requests);
  assert.equal(invalid.outcome, "dead_letter");
  assert.equal(invalid.errorCode, "INVALID_EVENT");
  assert.equal(content.calls.resolveResult, undefined);
  const invalidDlq = dlqEvents(publisher)[0];
  assert.equal(invalidDlq.topic, `${TOPICS.requests}.dlq`);
  assert.equal(invalidDlq.key, "invalid");
  assert.equal(invalidDlq.value.original, undefined);
  assert.doesNotMatch(JSON.stringify(invalidDlq), /not-json/);

  const wrongTopic = await processor.process(
    JSON.stringify(requestEvent()),
    TOPICS.imports,
  );
  assert.equal(wrongTopic.outcome, "dead_letter");
  assert.equal(wrongTopic.errorCode, "INVALID_TOPIC");
  assert.equal(content.calls.resolveResult, undefined);

  const missingField = requestEvent();
  delete (missingField.data as unknown as Record<string, unknown>).options;
  const invalidData = await processor.process(JSON.stringify(missingField), TOPICS.requests);
  assert.equal(invalidData.errorCode, "INVALID_EVENT");
});

test("les options privées, les clés incohérentes et les erreurs internes ne divulguent aucun texte en DLQ", async () => {
  const { processor, publisher, content } = setup();
  for (const options of [{ text: "privé" }, { language: "privé" }, { speed: 5 }]) {
    const event = requestEvent({ options });
    const result = await processor.process(JSON.stringify(event), TOPICS.requests, event.data.requestId);
    assert.equal(result.errorCode, "INVALID_EVENT");
  }
  const event = requestEvent();
  const wrong = await processor.process(JSON.stringify(event), TOPICS.requests, randomUUID());
  assert.equal(wrong.errorCode, "INVALID_KEY");
  assert.equal(content.calls.resolveResult, undefined);
  content.failures.getChapter = Array(4).fill(new Error("privé"));
  const failed = await processor.process(JSON.stringify(event), TOPICS.requests, event.data.requestId);
  assert.equal(failed.errorCode, "INTERNAL_ERROR");
  assert.equal(dlqEvents(publisher).length, 5);
  assert.doesNotMatch(JSON.stringify(publisher.events), /privé/);
});

test("redelivering the same request reuses the persisted result and does not duplicate work", async () => {
  const { processor, content, publisher } = setup();
  const event = requestEvent();
  const raw = JSON.stringify(event);
  const first = await processor.process(raw, TOPICS.requests);
  const second = await processor.process(raw, TOPICS.requests);
  assert.equal(first.outcome, "processed");
  assert.equal(second.outcome, "processed");
  assert.equal(content.storeCalls.length, 1);
  assert.equal(content.calls.getChapter.length, 1);
  const statuses = statusEvents(publisher);
  assert.equal(statuses.length, 4);
  const completedIds = statuses
    .filter((entry) => (entry.value.data as { status: string }).status === "completed")
    .map((entry) => (entry.value.data as { resultId: string }).resultId);
  assert.equal(new Set(completedIds).size, 1);
  assert.equal(dlqEvents(publisher).length, 0);
});

test("private imports read content through the internal API, complete idempotently and fail on mismatch", async () => {
  const { processor, content, publisher } = setup();
  const event = privateEvent();
  content.importEntries.set(event.data.importId, {
    status: "pending",
    content: {
      importId: event.data.importId,
      userId: event.data.userId,
      fileName: "roman.txt",
      content: "Texte privé.",
    },
  });

  const outcome = await processor.process(JSON.stringify(event), TOPICS.imports);
  assert.deepEqual(outcome, { outcome: "processed", attempts: 1 });
  assert.equal(content.calls.startImport.length, 1);
  assert.equal(content.calls.getImportContent.length, 1);
  assert.equal(content.completeBodies.length, 1);
  assert.deepEqual(content.completeBodies[0], {});
  assert.equal(publisher.events.length, 0);

  const redelivered = await processor.process(JSON.stringify(event), TOPICS.imports);
  assert.equal(redelivered.outcome, "processed");
  assert.equal(content.calls.getImportContent.length, 1);
  assert.equal(content.completeBodies.length, 1);
  assert.equal(publisher.events.length, 0);

  const mismatch = privateEvent();
  content.importEntries.set(mismatch.data.importId, {
    status: "pending",
    content: {
      importId: mismatch.data.importId,
      userId: randomUUID(),
      fileName: "autre.txt",
      content: "Texte d'un autre utilisateur.",
    },
  });
  const rejected = await processor.process(JSON.stringify(mismatch), TOPICS.imports);
  assert.equal(rejected.outcome, "dead_letter");
  assert.equal(rejected.errorCode, "IMPORT_OWNER_MISMATCH");
  assert.equal(dlqEvents(publisher).length, 1);
  assert.deepEqual(content.failedImports.at(-1), {
    importId: mismatch.data.importId,
    errorCode: "IMPORT_OWNER_MISMATCH",
  });
  assert.equal(content.calls.completeImport.length, 1);
});

test("source imports use configured connectors, retry transient errors and dead-letter missing sources", async () => {
  const { processor, content, publisher, sources, sleeps } = setup();
  const work: SourceWork = {
    title: "Œuvre publique",
    chapters: [{ chapterNumber: 1, title: "Chapitre I", text: "Texte public." }],
  };
  const connector = new FakeConnector(work);
  connector.failures = [transientError("SOURCE_UNAVAILABLE", "temporary outage")];
  sources.connectors.set("test-source", connector);
  const event = sourceEvent();

  const outcome = await processor.process(JSON.stringify(event), TOPICS.imports);
  assert.deepEqual(outcome, { outcome: "processed", attempts: 2 });
  assert.deepEqual(sleeps, [2000]);
  assert.equal(connector.calls.length, 2);
  assert.deepEqual(connector.calls[1], {
    sourceWorkId: event.data.sourceWorkId,
    correlationId: event.correlationId,
  });
  assert.equal(content.completeBodies.length, 1);
  assert.deepEqual(content.completeBodies[0], {
    title: work.title,
    chapters: work.chapters,
  });
  assert.equal(publisher.events.length, 0);

  const completedReplay = await processor.process(JSON.stringify(event), TOPICS.imports);
  assert.equal(completedReplay.outcome, "processed");
  assert.equal(connector.calls.length, 2);
  assert.equal(content.completeBodies.length, 1);

  const missing = sourceEvent();
  missing.data.sourceId = "missing-source";
  const missingOutcome = await processor.process(JSON.stringify(missing), TOPICS.imports);
  assert.equal(missingOutcome.outcome, "dead_letter");
  assert.equal(missingOutcome.errorCode, "SOURCE_NOT_CONFIGURED");
  assert.equal(dlqEvents(publisher).length, 1);
  assert.equal(content.failedImports.at(-1)?.errorCode, "SOURCE_NOT_CONFIGURED");

  const invalidConnector = new FakeConnector({
    title: "Invalid",
    chapters: [{ chapterNumber: 2, title: "Mauvais numéro", text: "Texte" }],
  });
  sources.connectors.set("bad-source", invalidConnector);
  const invalid = sourceEvent();
  invalid.data.sourceId = "bad-source";
  const invalidOutcome = await processor.process(JSON.stringify(invalid), TOPICS.imports);
  assert.equal(invalidOutcome.outcome, "dead_letter");
  assert.equal(invalidOutcome.errorCode, "INVALID_SOURCE_DATA");
});

test("import completion retries after transient failures and failed imports are idempotent", async () => {
  const { processor, content, sleeps } = setup();
  const event = privateEvent();
  content.importEntries.set(event.data.importId, {
    status: "pending",
    content: {
      importId: event.data.importId,
      userId: event.data.userId,
      fileName: "roman.txt",
      content: "Texte privé.",
    },
  });
  content.failures.completeImport = [
    transientError("CONTENT_UNAVAILABLE", "temporary"),
    transientError("CONTENT_UNAVAILABLE", "temporary"),
  ];
  const outcome = await processor.process(JSON.stringify(event), TOPICS.imports);
  assert.deepEqual(outcome, { outcome: "processed", attempts: 3 });
  assert.deepEqual(sleeps, [2000, 4000]);
  assert.equal(content.completeBodies.length, 1);

  const failing = privateEvent();
  content.importEntries.set(failing.data.importId, {
    status: "pending",
    content: {
      importId: failing.data.importId,
      userId: failing.data.userId,
      fileName: "roman.txt",
      content: "Texte privé.",
    },
  });
  content.failures.completeImport = [
    permanentError("CONTENT_REJECTED", "rejected"),
  ];
  const failed = await processor.process(JSON.stringify(failing), TOPICS.imports);
  assert.equal(failed.outcome, "dead_letter");
  assert.equal(content.failedImports.at(-1)?.importId, failing.data.importId);
});

test("summary length is deterministic and bounded", () => {
  const text = "Première phrase. Deuxième phrase ! Troisième phrase ? Quatrième phrase.";
  const short = generateSummary(text, { summaryLength: "short" });
  const medium = generateSummary(text, { summaryLength: "medium" });
  assert.equal(short, "Première phrase. Deuxième phrase !");
  assert.equal(short, generateSummary(text, { summaryLength: "short" }));
  assert.equal(medium.includes("Troisième phrase"), true);
  assert.equal(generateSummary("Sans ponctuation", {}), "Sans ponctuation");
  assert.equal(generateSummary("a ".repeat(2000), { summaryLength: "short" }).length <= 700, true);

});

test("la taille du flux WAV est corrigée et les sorties invalides sont refusées", () => {
  assert.throws(() => finalizeWav(Buffer.alloc(44)));
  assert.throws(() => finalizeWav(Buffer.alloc(256)));
  const first = finalizeWav(testWav());
  assert.equal(first.readUInt32LE(4), first.length - 8);
  assert.equal(first.toString("ascii", 0, 4), "RIFF");
  assert.equal(first.toString("ascii", 8, 12), "WAVE");
  assert.equal(first.readUInt16LE(20), 1);
  assert.equal(first.readUInt16LE(22), 1);
  assert.equal(first.readUInt32LE(24), 22_050);
  assert.equal(first.readUInt16LE(34), 16);
  assert.equal(first.readUInt32LE(40), first.length - 44);
});
