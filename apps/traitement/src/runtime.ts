import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from "@nestjs/common";
import { Kafka, type Consumer } from "kafkajs";
import type { WorkerConfig } from "./config";
import { TOPICS } from "./event-validation";
import { MessageProcessor } from "./processor";
import { KafkaPublisher } from "./publisher";
import { WORKER_CONFIG } from "./tokens";

const pause = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

// Le client peut rester connecté localement après la perte du broker.
// Seuls un rattachement au groupe et les battements confirmés renouvellent ce délai.
export class GroupHealth {
  private lastContact?: number;

  contact(now = Date.now()): void { this.lastContact = now; }
  reset(): void { this.lastContact = undefined; }
  ready(now = Date.now()): boolean {
    return this.lastContact !== undefined && now - this.lastContact < 12000;
  }
}

@Injectable()
export class WorkerRuntime implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(WorkerRuntime.name);
  private consumer?: Consumer;
  private releaseConsumer?: () => void;
  private readonly group = new GroupHealth();
  private stopping = false;

  constructor(
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    private readonly publisher: KafkaPublisher,
    private readonly processor: MessageProcessor,
  ) {}

  onApplicationBootstrap(): void {
    void this.runLoop();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.stop();
  }

  isReady(): boolean {
    return !this.stopping && this.group.ready();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.group.reset();
    this.releaseConsumer?.();
    this.releaseConsumer = undefined;
    if (this.consumer) {
      try {
        await this.consumer.disconnect();
      } catch {
        // Consumer shutdown is best effort.
      }
      this.consumer = undefined;
    }
    try {
      await this.publisher.disconnect();
    } catch {
      // Producer shutdown is best effort.
    }
  }

  private async runLoop(): Promise<void> {
    while (!this.stopping) {
      try {
        await this.runConsumer();
      } catch (error) {
        this.group.reset();
        if (!this.stopping) {
          this.logger.error("Worker consumer stopped; reconnecting", error instanceof Error ? error.stack : undefined);
        }
      }
      if (!this.stopping) await pause(2000);
    }
  }

  private async runConsumer(): Promise<void> {
    if (this.stopping) return;
    await this.publisher.connect();
    if (this.stopping) return;
    const kafka = new Kafka({
      clientId: "mozart-traitement-consumer",
      brokers: this.config.kafkaBrokers,
    });
    const consumer = kafka.consumer({ groupId: this.config.consumerGroup, heartbeatInterval: 3000 });
    this.consumer = consumer;
    let release: (() => void) | undefined;
    const keepAlive = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.releaseConsumer = release;
    const contact = () => { if (this.consumer === consumer) this.group.contact(); };
    const lost = () => { if (this.consumer === consumer) this.group.reset(); };
    consumer.on(consumer.events.GROUP_JOIN, contact);
    consumer.on(consumer.events.HEARTBEAT, contact);
    consumer.on(consumer.events.DISCONNECT, lost);
    consumer.on(consumer.events.STOP, lost);
    consumer.on(consumer.events.REBALANCING, lost);
    consumer.on(consumer.events.CRASH, event => {
      lost();
      if (!event.payload.restart) release?.();
    });
    try {
      await consumer.connect();
      await consumer.subscribe({
        topics: [TOPICS.imports, TOPICS.requests],
        fromBeginning: this.config.kafkaFromBeginning,
      });
      await consumer.run({
        autoCommit: false,
        eachMessage: async ({ topic, partition, message }) => {
          if (this.stopping) return;
          try {
            await this.processor.process(message.value?.toString("utf8") ?? "", topic, message.key?.toString("utf8") ?? "");
            await consumer.commitOffsets([{
              topic,
              partition,
              offset: (BigInt(message.offset) + 1n).toString(),
            }]);
          } catch (error) {
            this.logger.error(
              `Message ${topic}:${partition}:${message.offset} was not committed`,
              error instanceof Error ? error.stack : undefined,
            );
            throw error;
          }
        },
      });
      await keepAlive;
    } finally {
      if (this.releaseConsumer === release) this.releaseConsumer = undefined;
      this.group.reset();
      if (this.consumer === consumer) this.consumer = undefined;
      try {
        await consumer.disconnect();
      } catch {
        // Consumer shutdown is best effort.
      }
    }
  }
}
