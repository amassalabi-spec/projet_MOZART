import { Module } from "@nestjs/common";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { SigningKeys } from "./signing-keys";

@Module({ controllers: [AuthController], providers: [AuthService, SigningKeys] })
export class AuthModule {}
