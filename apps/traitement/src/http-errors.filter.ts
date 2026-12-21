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

interface RequestWithId extends Request {
  requestId?: string;
}

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<RequestWithId>();
    const response = context.getResponse<Response>();
    const status = exception instanceof HttpException
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;
    const requestId = request.requestId ?? randomUUID();
    if (!(exception instanceof HttpException)) {
      this.logger.error(
        `Unhandled worker request failure (${request.method} ${request.path}, request ${requestId})`,
        exception instanceof Error ? exception.stack : undefined,
      );
    }
    const exceptionResponse = exception instanceof HttpException
      ? exception.getResponse()
      : undefined;
    const detail = typeof exceptionResponse === "string"
      ? exceptionResponse
      : exceptionResponse && typeof exceptionResponse === "object"
        && "message" in exceptionResponse
        ? String(exceptionResponse.message)
        : status === HttpStatus.INTERNAL_SERVER_ERROR
          ? "An unexpected error occurred"
          : "The request could not be completed";
    response
      .status(status)
      .setHeader("X-Request-Id", requestId)
      .type("application/problem+json")
      .json({
        type: "about:blank",
        title: status === HttpStatus.SERVICE_UNAVAILABLE ? "Service Unavailable" : "Error",
        status,
        detail,
        instance: request.path,
        requestId,
      });
  }
}
