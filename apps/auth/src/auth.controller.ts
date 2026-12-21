import { Controller, Post, Body, Get, UseGuards } from "@nestjs/common";
import { AuthService } from "./auth.service";

@Controller("api/v1/auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post("signup")
  async signup(@Body() dto: { email: string; password: string; name: string }) {
    return this.authService.signup(dto);
  }

  @Post("signin")
  async signin(@Body() dto: { email: string; password: string }) {
    return this.authService.signin(dto);
  }

  @Get("me")
  async me() {
    return { authenticated: true };
  }
}
