import { Body, Controller, Get, Headers, HttpCode, Post, Res, UnauthorizedException } from "@nestjs/common";
import type { Response } from "express";
import { AuthService } from "./auth.service";
import { SigningKeys } from "./signing-keys";

@Controller()
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly keys: SigningKeys) {}

  @Post("api/v1/auth/inscription")
  signup(@Body() body: unknown) { return this.auth.signup(body); }

  @Post("api/v1/auth/connexion")
  @HttpCode(200)
  async signin(@Body() body: unknown, @Res({ passthrough: true }) response: Response) {
    const token = await this.keys.sign(await this.auth.signin(body));
    response.cookie("__Host-mozart", token, { httpOnly: true, secure: true, path: "/", sameSite: "lax" });
    return { authenticated: true };
  }

  @Get("api/v1/auth/moi")
  me(@Headers("x-user-id") id?: string, @Headers("x-service-token") service?: string) {
    if (!service || service !== process.env.GATEWAY_SERVICE_TOKEN || !id ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id)) {
      throw new UnauthorizedException();
    }
    return this.auth.profile(id);
  }

  @Get(".well-known/jwks.json")
  publicKeys() { return this.keys.jwks; }

  @Get("sante/vivant")
  live() { return { status: "ok" }; }

  @Get("sante/pret")
  ready() { return this.auth.ready(); }
}
