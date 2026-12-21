import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { timingSafeEqual } from "node:crypto";
import type { Request } from "express";

export interface MozartRequest extends Request {
  userId?: string;
  requestId?: string;
}

function isValidUuid(value: string | undefined): value is string {
  return value !== undefined
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function hasExpectedToken(actual: string | undefined, expected: string | undefined): boolean {
  if (!actual || !expected) return false;
  const actualBytes = Buffer.from(actual);
  const expectedBytes = Buffer.from(expected);
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}

function readTrustedUserId(request: MozartRequest): string | undefined {
  const userId = request.header("x-utilisateur-id") ?? request.header("x-user-id");
  if (userId && !isValidUuid(userId)) {
    throw new UnauthorizedException("Invalid user identity");
  }
  return userId;
}

@Injectable()
export class GatewayIdentityGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<MozartRequest>();
    if (!hasExpectedToken(request.header("x-service-token"), process.env.GATEWAY_SERVICE_TOKEN)) {
      throw new UnauthorizedException("Gateway service identity is required");
    }
    request.userId = readTrustedUserId(request);
    return true;
  }
}

@Injectable()
export class WorkerIdentityGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<MozartRequest>();
    if (!hasExpectedToken(request.header("x-service-token"), process.env.WORKER_SERVICE_TOKEN)) {
      throw new UnauthorizedException("Worker service identity is required");
    }
    return true;
  }
}

@Injectable()
export class InternalServiceGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<MozartRequest>();
    const serviceToken = request.header("x-service-token");
    const accepted = [process.env.REQUESTS_SERVICE_TOKEN, process.env.WORKER_SERVICE_TOKEN]
      .some((expected) => hasExpectedToken(serviceToken, expected));
    if (!accepted) {
      throw new UnauthorizedException("Service identity is required");
    }
    request.userId = readTrustedUserId(request);
    return true;
  }
}

export function requireUserId(request: MozartRequest): string {
  if (!isValidUuid(request.userId)) {
    throw new UnauthorizedException("A verified user identity is required");
  }
  return request.userId;
}
