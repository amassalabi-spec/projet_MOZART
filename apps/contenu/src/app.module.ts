import { Module } from "@nestjs/common";
import { ContentController, InternalImportController } from "./content.controller";
import { ContentService } from "./content.service";
import { GatewayIdentityGuard, WorkerIdentityGuard } from "./identity.guards";
import { MongoService } from "./mongo.service";
import { SourceEligibilityClient } from "./source-eligibility.client";
import { HealthController } from "./health.controller";

@Module({
  controllers: [ContentController, InternalImportController, HealthController],
  providers: [
    ContentService,
    GatewayIdentityGuard,
    MongoService,
    SourceEligibilityClient,
    WorkerIdentityGuard,
  ],
})
export class AppModule {}
