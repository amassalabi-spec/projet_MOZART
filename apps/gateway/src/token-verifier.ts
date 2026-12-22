import { Injectable, UnauthorizedException } from "@nestjs/common";
import { createRemoteJWKSet, jwtVerify } from "jose";

export const origins = () => ({
  auth: process.env.AUTH_INTERNAL_URL ?? "http://auth:3000",
  catalogue: process.env.CATALOG_INTERNAL_URL ?? "http://catalogue:3000",
  contenu: process.env.CONTENT_INTERNAL_URL ?? "http://contenu:3000",
  requetes: process.env.REQUESTS_INTERNAL_URL ?? "http://requetes:3000",
});

@Injectable()
export class TokenVerifier {
  private readonly jwks = createRemoteJWKSet(new URL("/.well-known/jwks.json", origins().auth), {
    timeoutDuration: 2500, cooldownDuration: 2000, cacheMaxAge: 600000,
  });

  async verify(header?: string) {
    const token = /^Bearer ([^\s]+)$/i.exec(header ?? "")?.[1];
    if (!token) throw new UnauthorizedException();
    try {
      const { payload, protectedHeader } = await jwtVerify(token, this.jwks, {
        algorithms: ["RS256"], issuer: "mozart-auth", audience: "mozart",
        requiredClaims: ["sub", "exp", "role"],
      });
      if (!protectedHeader.kid || !payload.sub ||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(payload.sub)
          || typeof payload.role !== "string" || !/^[\w-]{1,40}$/.test(payload.role)) {
        throw new UnauthorizedException();
      }
      return { id: payload.sub, role: payload.role };
    } catch {
      throw new UnauthorizedException();
    }
  }
}
