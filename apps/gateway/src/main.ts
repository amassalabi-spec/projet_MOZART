import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { GatewayModule } from "./gateway.module";
import { HttpExceptionFilter } from "./http-exception.filter";

export async function createApp() {
  const app = await NestFactory.create(GatewayModule, { bodyParser: false, logger: ["error", "warn"] });
  app.use((req: Request, res: Response, next: NextFunction) => {
    const candidate = req.header("x-request-id");
    const id = candidate && /^[\w.:-]{1,128}$/.test(candidate) ? candidate : randomUUID();
    res.setHeader("x-request-id", id);
    res.setHeader("Cache-Control", "private, no-store");
    next();
  });
  app.useGlobalFilters(new HttpExceptionFilter());
  return app;
}

if (require.main === module) {
  void createApp().then(app => app.enableShutdownHooks().listen(Number(process.env.PORT ?? 3000), "0.0.0.0"));
}
