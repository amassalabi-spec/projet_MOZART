import { Kafka, type Producer } from "kafkajs";
import { transientError } from "./errors";

export interface EventPublisher {
  publish(topic: string, key: string, value: Record<string, unknown>): Promise<void>;
}

export class KafkaPublisher implements EventPublisher {
  private readonly producer: Producer;
  private connected = false;

  constructor(brokers: string[], clientId = "mozart-traitement") {
    const kafka = new Kafka({ clientId, brokers });
    this.producer = kafka.producer({ idempotent: true, maxInFlightRequests: 1 });
  }

  async connect(): Promise<void> {
    if (this.connected) return;
    await this.producer.connect();
    this.connected = true;
  }

  async disconnect(): Promise<void> {
    if (!this.connected) return;
    this.connected = false;
    await this.producer.disconnect();
  }

  async publish(
    topic: string,
    key: string,
    value: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.producer.send({
        topic,
        acks: -1,
        messages: [{ key, value: JSON.stringify(value) }],
      });
    } catch {
      throw transientError("KAFKA_UNAVAILABLE", "Kafka publication failed");
    }
  }
}
