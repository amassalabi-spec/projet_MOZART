import "reflect-metadata";
import { randomUUID } from "node:crypto";
import express from "express";
import type { NextFunction, Response } from "express";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { getRequestsPort } from "./config";
import { ProblemDetailsFilter } from "./http-errors.filter";
import type { MozartRequest } from "./identity.guards";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.use(express.json({ limit: "1mb" }));
  app.use((request: MozartRequest, response: Response, next: NextFunction) => {
    const incoming = request.header("x-request-id");
    request.requestId = incoming && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(incoming)
      ? incoming
      : randomUUID();
    response.setHeader("X-Request-Id", request.requestId);
    next();
  });
  app.useGlobalFilters(new ProblemDetailsFilter());
  app.enableShutdownHooks();
  await app.listen(getRequestsPort(), "0.0.0.0");
}

void bootstrap();
