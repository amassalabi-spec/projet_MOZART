import { Module } from "@nestjs/common";
import {
  loadWorkerConfig,
  processorConfig,
  type WorkerConfig,
} from "./config";
import { ContentClient } from "./content.client";
import { HealthController } from "./health.controller";
import { MessageProcessor } from "./processor";
import { KafkaPublisher } from "./publisher";
import { WorkerRuntime } from "./runtime";
import { SourceConnectorRegistry } from "./source-connectors";
import { WORKER_CONFIG } from "./tokens";

@Module({
  controllers: [HealthController],
  providers: [
    {
      provide: WORKER_CONFIG,
      useFactory: (): WorkerConfig => loadWorkerConfig(),
    },
    {
      provide: KafkaPublisher,
      useFactory: (config: WorkerConfig) => new KafkaPublisher(config.kafkaBrokers),
      inject: [WORKER_CONFIG],
    },
    {
      provide: ContentClient,
      useFactory: (config: WorkerConfig) => new ContentClient({
        baseUrl: config.contentInternalUrl,
        serviceToken: config.contentServiceToken,
        timeoutMs: config.contentTimeoutMs,
        importTimeoutMs: config.contentImportTimeoutMs,
      }),
      inject: [WORKER_CONFIG],
    },
    {
      provide: SourceConnectorRegistry,
      useFactory: (config: WorkerConfig) => new SourceConnectorRegistry(
        config.sourceConnectors,
        config.sourceTimeoutMs,
      ),
      inject: [WORKER_CONFIG],
    },
    {
      provide: MessageProcessor,
      useFactory: (
        content: ContentClient,
        publisher: KafkaPublisher,
        sources: SourceConnectorRegistry,
        config: WorkerConfig,
      ) => new MessageProcessor({
        content,
        publisher,
        sources,
        config: processorConfig(config),
      }),
      inject: [ContentClient, KafkaPublisher, SourceConnectorRegistry, WORKER_CONFIG],
    },
    WorkerRuntime,
  ],
})
export class AppModule {}
