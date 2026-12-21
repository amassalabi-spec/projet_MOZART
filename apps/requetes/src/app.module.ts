import { Module } from "@nestjs/common";
import { ContentChapterClient } from "./content-chapter.client";
import { DatabaseService } from "./database/database.service";
import { HealthController } from "./health.controller";
import { GatewayIdentityGuard } from "./identity.guards";
import { RequestsController } from "./requests.controller";
import { RequestsService } from "./requests.service";

@Module({
  controllers: [RequestsController, HealthController],
  providers: [
    ContentChapterClient,
    DatabaseService,
    GatewayIdentityGuard,
    RequestsService,
  ],
})
export class AppModule {}
