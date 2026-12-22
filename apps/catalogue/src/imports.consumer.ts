import { Kafka } from "kafkajs";
import type { Pool } from "pg";
import { setTimeout as delay } from "node:timers/promises";
import { openDatabase } from "./migrate";
import { Sources } from "./sources";
import { uuid } from "./catalogue.service";

const topic = "mozart.contenu.importe";
const retries = [2000, 4000, 8000];

function exact(object: unknown, fields: string[]): object is Record<string, unknown> {
  return !!object && typeof object === "object" && !Array.isArray(object)
    && Object.keys(object).length === fields.length && fields.every(f => Object.hasOwn(object, f));
}

const positive = (x: unknown) => typeof x === "number" && Number.isSafeInteger(x) && x > 0 && x <= 2147483647;
const isId = (x: unknown) => typeof x === "string" && uuid.test(x);

export function parseImport(raw: string, key: string, sources: Sources) {
  let envelope: unknown;
  try { envelope = JSON.parse(raw); } catch { return; }
  if (!exact(envelope, ["id", "time", "source", "version", "type", "correlationId", "data"])
    || !isId(envelope.id) || !isId(envelope.correlationId)
    || envelope.type !== "contenu.importe" || envelope.version !== 2 || envelope.source !== "contenu"
    || typeof envelope.time !== "string" || !Number.isFinite(Date.parse(envelope.time))) return;
  const data = envelope.data;
  if (!exact(data, ["bookId", "contentVersion", "chapterCount", "sourceId", "sourceWorkId", "licenseId"])
    || !isId(data.bookId) || data.bookId !== key || !positive(data.contentVersion) || !positive(data.chapterCount)
    || typeof data.sourceId !== "string" || typeof data.sourceWorkId !== "string") return;
  const work = sources.find(data.sourceId, data.sourceWorkId);
  if (!work || work.licenseId !== data.licenseId) return;
  return { ...envelope, data };
}

interface ImportHandler {
  db: Pick<Pool, "query">;
  sources: Sources;
  deadLetter: (message: Record<string, unknown>) => Promise<void>;
  sleep?: (ms: number) => Promise<void>;
}

export async function project(raw: string, key: string, handler: ImportHandler) {
  const event = parseImport(raw, key, handler.sources);
  let attempts = 1;
  if (event) {
    const d = event.data;
    while (true) {
      try {
        await handler.db.query(`
          INSERT INTO public_books (book_id, source_id, source_work_id, license_id, chapter_count, content_version)
          VALUES ($1,$2,$3,$4,$5,$6)
          ON CONFLICT (book_id) DO UPDATE SET
            chapter_count = excluded.chapter_count, content_version = excluded.content_version,
            license_id = excluded.license_id, updated_at = now()
          WHERE public_books.content_version < excluded.content_version
            AND public_books.source_id = excluded.source_id
            AND public_books.source_work_id = excluded.source_work_id`,
          [d.bookId, d.sourceId, d.sourceWorkId, d.licenseId, d.chapterCount, d.contentVersion]);
        return;
      } catch (error) {
        const code = (error as { code?: string }).code ?? "";
        if (/^(22|23|42)/.test(code) || attempts > retries.length) break;
        await (handler.sleep ?? delay)(retries[attempts - 1]);
        attempts++;
      }
    }
  }
  // Seules les enveloppes validées sont conservées. Un message invalide peut contenir un livre privé.
  await handler.deadLetter({
    ...event, consumer: "catalogue", failedAt: new Date().toISOString(), attempts,
    errorCode: event ? "PROJECTION_FAILED" : "INVALID_IMPORT",
    errorMessage: event ? "Projection failed" : "Rejected import or invalid provenance",
  });
}

async function main() {
  const db = openDatabase();
  const sources = new Sources();
  const kafka = new Kafka({ clientId: "mozart-catalogue", brokers: (process.env.KAFKA_BROKERS ?? "kafka:9092").split(",") });
  const consumer = kafka.consumer({ groupId: "catalogue", sessionTimeout: 60000 });
  const producer = kafka.producer({ idempotent: true, maxInFlightRequests: 1 });
  let stop!: () => void;
  const stopped = new Promise<void>(resolve => { stop = resolve; });
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  consumer.on(consumer.events.CRASH, ({ payload }) => {
    if (!payload.restart) { process.exitCode = 1; stop(); }
  });
  try {
    await producer.connect();
    await consumer.connect();
    await consumer.subscribe({ topic, fromBeginning: true });
    await consumer.run({
      autoCommit: false,
      eachMessage: async ({ message, partition, heartbeat }) => {
        const key = message.key?.toString() ?? "";
        await project(message.value?.toString() ?? "", key, {
          db, sources,
          sleep: async ms => { await delay(ms); await heartbeat(); },
          deadLetter: async value => {
            await producer.send({ topic: topic + ".dlq", acks: -1,
              messages: [{ key: uuid.test(key) ? key : "invalid", value: JSON.stringify(value) }] });
          },
        });
        await consumer.commitOffsets([{ topic, partition, offset: String(BigInt(message.offset) + 1n) }]);
      },
    });
    await stopped;
  } finally {
    await consumer.disconnect();
    await producer.disconnect();
    await db.end();
  }
}

if (require.main === module) void main();
