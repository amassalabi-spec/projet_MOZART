import { Module } from "@nestjs/common";
import { CatalogueController } from "./catalogue.controller";
import { CatalogueService } from "./catalogue.service";
import { Sources } from "./sources";

@Module({ controllers: [CatalogueController], providers: [CatalogueService, Sources] })
export class CatalogueModule {}
