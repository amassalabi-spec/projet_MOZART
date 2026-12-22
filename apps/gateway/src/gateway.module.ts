import { Module } from "@nestjs/common";
import { GatewayController } from "./gateway.controller";
import { TokenVerifier } from "./token-verifier";

@Module({ controllers: [GatewayController], providers: [TokenVerifier] })
export class GatewayModule {}
