import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import { randomUUID } from "node:crypto";
import {
  GatewayIdentityGuard,
  requireUserId,
  type MozartRequest,
} from "./identity.guards";
import {
  RequestsService,
  type AcceptedRequestView,
  type RequestView,
} from "./requests.service";

@Controller("api/v1/requetes")
@UseGuards(GatewayIdentityGuard)
export class RequestsController {
  constructor(private readonly requests: RequestsService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  async create(
    @Req() request: MozartRequest,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AcceptedRequestView> {
    const result = await this.requests.createRequest(
      {
        userId: requireUserId(request),
        idempotencyKeyHeader: idempotencyKey,
        requestId: request.requestId ?? randomUUID(),
      },
      body,
    );
    response.setHeader("Location", result.location);
    return result.request;
  }

  @Get()
  async list(@Req() request: MozartRequest): Promise<RequestView[]> {
    return this.requests.listRequests(requireUserId(request));
  }

  @Get(":requestId")
  async get(
    @Req() request: MozartRequest,
    @Param("requestId") requestId: string,
  ): Promise<RequestView> {
    return this.requests.getRequest(requestId, requireUserId(request));
  }
}
