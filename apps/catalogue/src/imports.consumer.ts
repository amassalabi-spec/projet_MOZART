import { Injectable, OnModuleInit, OnModuleDestroy } from "@nestjs/common";
import { Kafka, Producer, EachMessagePayload } from "kafkajs";
import { Pool } from "pg";
import { BadRequestException } from "@nestjs/common";

@Injectable()
export class ImportsKafkaConsumer implements OnModuleInit, OnModuleDestroy {
  private kafka!: Kafka;
  private producer!: Producer;
  private pool!: Pool;
  private running = false;

  onModuleInit() {
    this.kafka = new Kafka({
      clientId: "mozart-catalogue",
      brokers: (process.env.KAFKA_BROKERS ?? "kafka:9092").split(",").map((b) => b.trim()),
    });
    this.producer = this.kafka.producer({ idempotent: true, maxInFlightRequests: 1 });
    this.pool = new Pool({
      connectionString:
        process.env.CATALOGUE_DATABASE_URL ??
        "postgres://catalogue_user:mozart-catalogue-local@localhost:5432/catalogue",
    });

    this.running = true;
    this.consume();
  }

  async onModuleDestroy() {
    this.running = false;
    // Avoid type error on disconnect; just let the process exit clean up.
    // await this.producer.disconnect();
    // await this.kafka.disconnect();
    await this.pool.end();
  }

  private async consume(): Promise<void> {
    if (!this.running) return;
    const consumer = this.kafka.consumer({ groupId: "catalogue" });

    await consumer.connect();
    await consumer.subscribe({ topics: ["mozart.contenu.importe"], fromBeginning: false });

    await consumer.run({
      autoCommit: false,
      eachMessage: async (message: EachMessagePayload) => {
        if (!this.running) return;

        const raw = message.message.value?.toString();
        if (!raw) {
          await this.produceToDlq(message, "empty message");
          return;
        }

        let event;
        try {
          event = JSON.parse(raw);
        } catch {
          await this.produceToDlq(message, "invalid JSON");
          return;
        }

        // Validate v2 and not private (must have sourceId and sourceWorkId)
        if (
          event.type !== "contenu.importe" ||
          event.version !== 2 ||
          !event.data?.sourceId ||
          !event.data?.sourceWorkId ||
          !event.data?.title
        ) {
          await this.produceToDlq(message, "unsupported event type/version/missing title");
          return;
        }

        const { bookId, sourceId, sourceWorkId, licenseId, chapterCount, contentVersion } =
          event.data;

        const client = await this.pool.connect();
        try {
          await client.query("BEGIN");
          await client.query(
            `INSERT INTO public_books (bookId, title, sourceId, sourceWorkId, licenseId, chapterCount, contentVersion, updatedAt)
             VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
             ON CONFLICT (bookId) DO UPDATE SET
               title = EXCLUDED.title,
               sourceId = EXCLUDED.sourceId,
               sourceWorkId = EXCLUDED.sourceWorkId,
               licenseId = EXCLUDED.licenseId,
               chapterCount = EXCLUDED.chapterCount,
               contentVersion = EXCLUDED.contentVersion,
               updatedAt = NOW()`,
            [
              bookId,
              event.data.title,
              sourceId,
              sourceWorkId,
              licenseId ?? null,
              chapterCount ?? null,
              contentVersion ?? null,
            ]
          );
          await client.query("COMMIT");
          console.log(
            `Upserted public_book bookId=${bookId} sourceId=${sourceId} title=${event.data.title}`,
          );
        } catch (err) {
          await client.query("ROLLBACK");
          console.error("Failed to upsert public_book", err);
          await this.produceToDlq(message, "database error: " + (err instanceof Error ? err.message : "unknown"));
        } finally {
          client.release();
        }
      },
    });
  }

  private async produceToDlq(message: EachMessagePayload, reason: string) {
    await this.producer.send({
      topic: `${message.topic}.dlq`,
      messages: [
        {
          key: message.message.key ?? "invalid",
          value: JSON.stringify({
            ...(JSON.parse(message.message.value?.toString() ?? "{}") as Record<string, unknown>),
            failedAt: new Date().toISOString(),
            consumer: "catalogue",
            attempts: 1,
            errorCode: "IMPORT_EVENT_INVALID",
            errorMessage: reason,
          }),
        },
      ],
    });
  }
}