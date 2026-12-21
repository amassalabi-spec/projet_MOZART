import { Injectable, UnauthorizedException } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { ExtractJwt, Strategy } from "passport-jwt";

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: process.env.JWT_SECRET || "super-secret-key",
    });
  }

  async validate(payload: { sub: string; email: string }) {
    // payload.sub is already a string thanks to JWT sign payload
    return { sub: payload.sub, email: payload.email };
  }
}
