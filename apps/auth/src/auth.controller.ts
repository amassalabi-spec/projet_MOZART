import { Controller, Post, Body, Get, Res, Req } from "@nestjs/common";
import { Response, Request } from "express";
import { AuthService } from "./auth.service";

@Controller("api/v1/auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post("signup")
  async signup(@Body() dto: { email: string; password: string; name: string }, @Res() res: Response) {
    const result = await this.authService.signup(dto);
    const token = result.token;
    res.cookie("token", token, {
      httpOnly: true,
      secure: false, // en développement; en prod mettre true derrière HTTPS
      sameSite: "lax",
      path: "/",
    });
    return result;
  }

  @Post("signin")
  async signin(@Body() dto: { email: string; password: string }, @Res() res: Response) {
    const result = await this.authService.signin(dto);
    const token = result.token;
    res.cookie("token", token, {
      httpOnly: true,
      secure: false,
      sameSite: "lax",
      path: "/",
    });
    return result;
  }

  @Get("me")
  async me(@Req() request: Request) {
    return request.user;
  }
}
