import "reflect-metadata";
import { Kafka, type Producer } from "kafkajs";
import { Pool } from "pg";
import { getRequestsDbConfig } from "./config";

interface PendingOutboxRow {
  id: string;
  topic: string;
  message_key: string;
  event: Record<string, unknown>;
}

const pause = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

async function publishPending(pool: Pool, producer: Producer): Promise<number> {
  const pending = await pool.query<PendingOutboxRow>(
    `SELECT id, topic, message_key, event
     FROM outbox_events
     WHERE published_at IS NULL
     ORDER BY created_at ASC, id ASC
     LIMIT 50`,
  );
  let published = 0;
  for (const entry of pending.rows) {
    await producer.send({
      topic: entry.topic,
      acks: -1,
      messages: [{
        key: entry.message_key,
        value: JSON.stringify(entry.event),
      }],
    });
    const result = await pool.query(
      `UPDATE outbox_events
       SET published_at = now()
       WHERE id = $1 AND published_at IS NULL`,
      [entry.id],
    );
    if (result.rowCount === 1) published++;
  }
  return published;
}

async function main(): Promise<void> {
  const pool = new Pool({
    ...getRequestsDbConfig(),
    connectionTimeoutMillis: 5000,
  });
  await pool.query("SELECT 1");

  const brokers = (process.env.KAFKA_BROKERS ?? "kafka:9092")
    .split(",")
    .map((broker) => broker.trim())
    .filter(Boolean);
  if (brokers.length === 0) {
    throw new Error("At least one KAFKA_BROKERS entry is required");
  }
  const kafka = new Kafka({ clientId: "mozart-requetes-outbox", brokers });
  const producer = kafka.producer({ idempotent: true, maxInFlightRequests: 1 });

  let stopping = false;
  process.once("SIGINT", () => { stopping = true; });
  process.once("SIGTERM", () => { stopping = true; });
  let connected = false;

  try {
    while (!stopping && !connected) {
      try {
        await producer.connect();
        connected = true;
      } catch (error) {
        console.error("Requests outbox relay could not connect to Kafka; retrying", error);
        await pause(1000);
      }
    }

    while (!stopping) {
      try {
        const published = await publishPending(pool, producer);
        if (published === 0) await pause(500);
      } catch (error) {
        console.error("Requests outbox relay failed; pending events will be retried", error);
        await pause(1000);
      }
    }
  } finally {
    if (connected) await producer.disconnect();
    await pool.end();
  }
}

void main();
