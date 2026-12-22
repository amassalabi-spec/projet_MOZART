import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { Kafka, type Producer } from "kafkajs";
import { AppModule } from "./app.module";
import { RequestsService } from "./requests.service";
import {
  consumeStatusEvent,
  STATUS_TOPIC,
} from "./status-event";

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ["error", "warn"],
  });
  const requests = app.get(RequestsService);
  const brokers = (process.env.KAFKA_BROKERS ?? "kafka:9092")
    .split(",")
    .map((broker) => broker.trim())
    .filter(Boolean);
  if (brokers.length === 0) {
    throw new Error("At least one KAFKA_BROKERS entry is required");
  }
  const kafka = new Kafka({
    clientId: "mozart-requetes-statuts",
    brokers,
  });
  const groupId = process.env.KAFKA_STATUS_CONSUMER_GROUP?.trim() || "requetes";
  const consumer = kafka.consumer({ groupId, sessionTimeout: 60000 });
  const producer: Producer = kafka.producer({
    idempotent: true,
    maxInFlightRequests: 1,
  });

  let stopping = false;
  let releaseStop: (() => void) | undefined;
  const stopped = new Promise<void>((resolve) => {
    releaseStop = resolve;
  });
  const stop = (): void => {
    if (stopping) return;
    stopping = true;
    releaseStop?.();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  consumer.on(consumer.events.CRASH, ({ payload }) => {
    if (!payload.restart) {
      process.exitCode = 1;
      stop();
    }
  });

  let producerConnected = false;
  try {
    await producer.connect();
    producerConnected = true;
    await consumer.connect();
    await consumer.subscribe({ topic: STATUS_TOPIC, fromBeginning: true });
    if (stopping) return;
    await consumer.run({
      autoCommit: false,
      eachMessage: async ({ topic: messageTopic, partition, message, heartbeat }) => {
        if (stopping) return;
        const offset = message.offset;
        const outcome = await consumeStatusEvent({
          raw: message.value?.toString("utf8"),
          key: message.key?.toString("utf8") ?? "",
          sleep: async ms => {
            await new Promise(resolve => setTimeout(resolve, ms));
            await heartbeat();
          },
          requests,
          publisher: {
            publish: async (dlqTopic, key, value) => {
              await producer.send({
                topic: dlqTopic,
                acks: -1,
                messages: [{ key, value: JSON.stringify(value) }],
              });
            },
          },
          commit: async () => {
            await consumer.commitOffsets([{
              topic: messageTopic,
              partition,
              offset: (BigInt(offset) + 1n).toString(),
            }]);
          },
          isStopping: () => stopping,
          onRetry: (_error, attempt) => {
            console.error(
              `Requests status consumer could not process ${partition}:${offset} `
              + `(attempt ${attempt + 1}); offset not committed`,
            );
          },
        });
        if (outcome === "dead_letter") {
          console.error(
            `Requests status consumer dead-lettered event at ${partition}:${offset}`,
          );
        }
      },
    });
    await stopped;
  } finally {
    if (producerConnected) {
      await producer.disconnect().catch(() => undefined);
    }
    await consumer.disconnect().catch(() => undefined);
    await app.close();
  }
}

void main();
