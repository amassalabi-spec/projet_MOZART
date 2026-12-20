import { Module } from "@nestjs/common";
import {
  ContentController,
  InternalBooksController,
  InternalImportController,
} from "./content.controller";
import { ContentService } from "./content.service";
import {
  GatewayIdentityGuard,
  InternalServiceGuard,
  WorkerIdentityGuard,
} from "./identity.guards";
import { MongoService } from "./mongo.service";
import { SourceEligibilityClient } from "./source-eligibility.client";
import { HealthController } from "./health.controller";

@Module({
  controllers: [
    ContentController,
    InternalBooksController,
    InternalImportController,
    HealthController,
  ],
  providers: [
    ContentService,
    GatewayIdentityGuard,
    InternalServiceGuard,
    MongoService,
    SourceEligibilityClient,
    WorkerIdentityGuard,
  ],
})
export class AppModule {}
