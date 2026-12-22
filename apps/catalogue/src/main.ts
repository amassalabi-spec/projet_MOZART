import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { CatalogueModule } from "./catalogue.module";
import { configureHttp } from "./http";

export async function createApp() {
  const app = await NestFactory.create(CatalogueModule, { logger: ["error", "warn"] });
  configureHttp(app);
  return app;
}

if (require.main === module) {
  void createApp().then(app => app.enableShutdownHooks().listen(Number(process.env.PORT ?? 3000), "0.0.0.0"));
}
