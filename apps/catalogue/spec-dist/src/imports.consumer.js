"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ImportsKafkaConsumer = void 0;
const common_1 = require("@nestjs/common");
const kafkajs_1 = require("kafkajs");
const pg_1 = require("pg");
let ImportsKafkaConsumer = class ImportsKafkaConsumer {
    kafka;
    producer;
    pool;
    running = false;
    onModuleInit() {
        this.kafka = new kafkajs_1.Kafka({
            clientId: "mozart-catalogue",
            brokers: (process.env.KAFKA_BROKERS ?? "kafka:9092").split(",").map((b) => b.trim()),
        });
        this.producer = this.kafka.producer({ idempotent: true, maxInFlightRequests: 1 });
        this.pool = new pg_1.Pool({
            connectionString: process.env.DATABASE_URL ??
                "postgres://requests_user:mozart-requests-local-only@localhost:5432/requetes",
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
    async consume() {
        if (!this.running)
            return;
        const consumer = this.kafka.consumer({ groupId: "catalogue" });
        await consumer.connect();
        await consumer.subscribe({ topics: ["mozart.contenu.importe"], fromBeginning: false });
        await consumer.run({
            autoCommit: false,
            eachMessage: async (message) => {
                if (!this.running)
                    return;
                const raw = message.message.value?.toString();
                if (!raw) {
                    await this.produceToDlq(message, "empty message");
                    return;
                }
                let event;
                try {
                    event = JSON.parse(raw);
                }
                catch {
                    await this.produceToDlq(message, "invalid JSON");
                    return;
                }
                // Validate v2 and not private (must have sourceId and sourceWorkId)
                if (event.type !== "contenu.importe" ||
                    event.version !== 2 ||
                    !event.data?.sourceId ||
                    !event.data?.sourceWorkId) {
                    await this.produceToDlq(message, "unsupported event type or version");
                    return;
                }
                const { bookId, sourceId, sourceWorkId, licenseId, chapterCount, contentVersion } = event.data;
                // Upsert idempotent into catalogue using bookId
                const client = await this.pool.connect();
                try {
                    await client.query(`INSERT INTO public_books (bookId, title, sourceId, sourceWorkId, licenseId, chapterCount, contentVersion, updatedAt)
             VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
             ON CONFLICT (bookId) DO UPDATE SET
               title = EXCLUDED.title,
               sourceId = EXCLUDED.sourceId,
               sourceWorkId = EXCLUDED.sourceWorkId,
               licenseId = EXCLUDED.licenseId,
               chapterCount = EXCLUDED.chapterCount,
               contentVersion = EXCLUDED.contentVersion,
               updatedAt = NOW()`, [
                        bookId,
                        event.data.title ?? null,
                        sourceId,
                        sourceWorkId,
                        licenseId ?? null,
                        chapterCount ?? null,
                        contentVersion ?? null,
                    ]);
                    console.log(`Upserted public_book bookId=${bookId} sourceId=${sourceId}`);
                }
                catch (err) {
                    console.error("Failed to upsert public_book", err);
                }
                finally {
                    client.release();
                }
            },
        });
    }
    async produceToDlq(message, reason) {
        await this.producer.send({
            topic: `${message.topic}.dlq`,
            messages: [
                {
                    key: message.message.key ?? "invalid",
                    value: JSON.stringify({
                        ...JSON.parse(message.message.value?.toString() ?? "{}"),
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
};
exports.ImportsKafkaConsumer = ImportsKafkaConsumer;
exports.ImportsKafkaConsumer = ImportsKafkaConsumer = __decorate([
    (0, common_1.Injectable)()
], ImportsKafkaConsumer);
