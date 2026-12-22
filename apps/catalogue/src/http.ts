import { HttpException, type ArgumentsHost, type INestApplication } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { STATUS_CODES } from "node:http";
import type { NextFunction, Request, Response } from "express";

export function configureHttp(app: INestApplication) {
  app.use((req: Request, res: Response, next: NextFunction) => {
    const id = req.header("x-request-id");
    res.setHeader("x-request-id", id && /^[\w.:-]{1,128}$/.test(id) ? id : randomUUID());
    res.setHeader("Cache-Control", "private, no-store");
    next();
  });
  app.useGlobalFilters({
    catch(error: unknown, host: ArgumentsHost) {
      const ctx = host.switchToHttp();
      const res = ctx.getResponse<Response>();
      const status = error instanceof HttpException ? error.getStatus() : 500;
      const title = STATUS_CODES[status] ?? "Error";
      res.status(status).type("application/problem+json").json({
        type: "about:blank", title, status, instance: ctx.getRequest<Request>().path,
        detail: status < 500 && error instanceof HttpException ? error.message : title,
        requestId: res.getHeader("x-request-id"),
      });
    },
  });
}
