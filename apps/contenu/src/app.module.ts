import { Module } from "@nestjs/common";
import {
  ContentController,
  InternalBooksController,
  InternalImportController,
  InternalResultsController,
  ResultMediaController,
} from "./content.controller";
import { ContentService } from "./content.service";
import { ResultsService } from "./results.service";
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
    InternalResultsController,
    ResultMediaController,
    HealthController,
  ],
  providers: [
    ContentService,
    GatewayIdentityGuard,
    InternalServiceGuard,
    MongoService,
    ResultsService,
    SourceEligibilityClient,
    WorkerIdentityGuard,
  ],
})
export class AppModule {}
