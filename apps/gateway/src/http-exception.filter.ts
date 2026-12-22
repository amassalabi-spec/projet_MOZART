import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from "@nestjs/common";
import { STATUS_CODES } from "node:http";
import type { Request, Response } from "express";

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    if (res.headersSent) return res.destroy();
    const status = error instanceof HttpException ? error.getStatus() : 500;
    const title = STATUS_CODES[status] ?? "Error";
    res.status(status).type("application/problem+json").json({
      type: "about:blank", status, title, detail: title,
      instance: http.getRequest<Request>().path, requestId: res.getHeader("x-request-id"),
    });
  }
}
