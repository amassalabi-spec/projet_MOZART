import "reflect-metadata";
import { Kafka, type Producer } from "kafkajs";
import { MongoService } from "./mongo.service";
import type { OutboxDocument } from "./types";

const pause = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

async function publishPending(mongo: MongoService, producer: Producer): Promise<number> {
  const pending = await mongo.outbox
    .find({ publishedAt: { $exists: false } })
    .sort({ createdAt: 1 })
    .limit(50)
    .toArray();
  let published = 0;
  for (const entry of pending) {
    await producer.send({
      topic: entry.topic,
      acks: -1,
      messages: [{
        key: entry.key,
        value: JSON.stringify(entry.event),
      }],
    });
    const result = await mongo.outbox.updateOne(
      { _id: entry._id, publishedAt: { $exists: false } },
      { $set: { publishedAt: new Date() } },
    );
    if (result.modifiedCount === 1) published++;
  }
  return published;
}

async function main(): Promise<void> {
  const mongo = new MongoService();
  await mongo.onModuleInit();
  const brokers = (process.env.KAFKA_BROKERS ?? "kafka:9092")
    .split(",")
    .map((broker) => broker.trim())
    .filter(Boolean);
  if (brokers.length === 0) throw new Error("At least one KAFKA_BROKERS entry is required");
  const kafka = new Kafka({ clientId: "mozart-contenu-outbox", brokers });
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
        console.error("Content outbox relay could not connect to Kafka; retrying", error);
        await pause(1000);
      }
    }

    while (!stopping) {
      try {
        const published = await publishPending(mongo, producer);
        if (published === 0) await pause(500);
      } catch (error) {
        console.error("Content outbox relay failed; pending events will be retried", error);
        await pause(1000);
      }
    }
  } finally {
    if (connected) await producer.disconnect();
    await mongo.onModuleDestroy();
  }
}

void main();
