import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AuthModule } from "./auth.module";
import { configureHttp } from "./http";

export async function createApp() {
  const app = await NestFactory.create(AuthModule, { logger: ["error", "warn"] });
  configureHttp(app);
  return app;
}

if (require.main === module) {
  void createApp().then(app => app.enableShutdownHooks().listen(Number(process.env.PORT ?? 3000), "0.0.0.0"));
}
