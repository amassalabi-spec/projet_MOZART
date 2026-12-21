import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { Kafka } from "kafkajs";
import { AppModule } from "./app.module";
import { RequestsService } from "./requests.service";

interface StatusEventEnvelope {
  id?: unknown;
  type?: unknown;
  version?: unknown;
  source?: unknown;
  time?: unknown;
  correlationId?: unknown;
  data?: unknown;
}

function parseStatusEvent(raw: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Status event must be a JSON object");
  }
  const envelope = parsed as StatusEventEnvelope;
  if (
    envelope.type !== "requete.statut_change"
    || envelope.version !== 1
    || envelope.source !== "traitement"
    || typeof envelope.data !== "object"
    || envelope.data === null
    || Array.isArray(envelope.data)
  ) {
    throw new Error("Invalid requete.statut_change envelope");
  }
  return envelope.data as Record<string, unknown>;
}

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
  const consumer = kafka.consumer({ groupId: "requetes" });
  const topic = "mozart.requetes.statuts";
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

  try {
    await consumer.connect();
    await consumer.subscribe({ topic, fromBeginning: false });
    if (stopping) return;
    await consumer.run({
      autoCommit: false,
      eachMessage: async ({ topic: messageTopic, partition, message }) => {
        if (stopping) return;
        const offset = message.offset;
        try {
          if (!message.value) {
            throw new Error("Empty status event");
          }
          const data = parseStatusEvent(message.value.toString("utf8"));
          await requests.applyTaskStatusChange(data);
          await consumer.commitOffsets([{
            topic: messageTopic,
            partition,
            offset: (Number(offset) + 1).toString(),
          }]);
        } catch (error) {
          console.error(
            `Requests status consumer rejected message at ${partition}:${offset}`,
            error,
          );
          await consumer.commitOffsets([{
            topic: messageTopic,
            partition,
            offset: (Number(offset) + 1).toString(),
          }]);
        }
      },
    });
    await stopped;
  } finally {
    await consumer.disconnect();
    await app.close();
  }
}

void main();
