import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { randomUUID } from "node:crypto";
import type { MozartRequest } from "./identity.guards";

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<MozartRequest & Request>();
    const response = context.getResponse<Response>();
    const status = exception instanceof HttpException
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;
    const requestId = request.requestId ?? randomUUID();

    if (!(exception instanceof HttpException)) {
      this.logger.error(
        `Unhandled request failure (${request.method} ${request.path}, request ${requestId})`,
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    if (response.headersSent) {
      return;
    }

    const exceptionResponse = exception instanceof HttpException
      ? exception.getResponse()
      : undefined;
    const detail = typeof exceptionResponse === "string"
      ? exceptionResponse
      : exceptionResponse && typeof exceptionResponse === "object"
        && "message" in exceptionResponse
        ? Array.isArray(exceptionResponse.message)
          ? exceptionResponse.message.join("; ")
          : String(exceptionResponse.message)
        : status === HttpStatus.INTERNAL_SERVER_ERROR
          ? "An unexpected error occurred"
          : "The request could not be completed";
    const titles: Record<number, string> = {
      400: "Bad Request",
      401: "Unauthorized",
      404: "Not Found",
      409: "Conflict",
      413: "Payload Too Large",
      415: "Unsupported Media Type",
      422: "Unprocessable Entity",
      500: "Internal Server Error",
      502: "Bad Gateway",
      503: "Service Unavailable",
      504: "Gateway Timeout",
    };

    response
      .status(status)
      .setHeader("X-Request-Id", requestId)
      .type("application/problem+json")
      .json({
        type: "about:blank",
        title: titles[status] ?? "Error",
        status,
        detail,
        instance: request.path,
        requestId,
      });
  }
}
