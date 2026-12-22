import { Injectable } from "@nestjs/common";
import { createPrivateKey, createPublicKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { calculateJwkThumbprint, SignJWT } from "jose";

async function publicJwk(key: KeyObject) {
  const jwk = key.export({ format: "jwk" });
  if (jwk.kty !== "RSA" || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
    throw new Error("Expected an RSA key of at least 2048 bits");
  }
  return { ...jwk, alg: "RS256", use: "sig", kid: await calculateJwkThumbprint(jwk) };
}

@Injectable()
export class SigningKeys {
  private readonly key: KeyObject;
  readonly jwks: Promise<{ keys: Awaited<ReturnType<typeof publicJwk>>[] }>;

  constructor() {
    const pem = process.env.JWT_PRIVATE_KEY?.replace(/\\n/g, "\n");
    if (pem) this.key = createPrivateKey(pem);
    else if (process.env.AUTH_EPHEMERAL_KEYS === "true") {
      this.key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    } else throw new Error("JWT_PRIVATE_KEY is required");

    const previous = process.env.JWT_PREVIOUS_PUBLIC_KEY?.replace(/\\n/g, "\n");
    const keys = [publicJwk(createPublicKey(this.key))];
    if (previous) keys.push(publicJwk(createPublicKey(previous)));
    this.jwks = Promise.all(keys).then(keys => ({ keys }));
  }

  async onModuleInit() { await this.jwks; }

  async sign(sub: string) {
    const { keys } = await this.jwks;
    return new SignJWT({ role: "utilisateur" })
      .setProtectedHeader({ alg: "RS256", kid: keys[0].kid, typ: "JWT" })
      .setSubject(sub).setIssuer("mozart-auth").setAudience("mozart")
      .setIssuedAt().setExpirationTime("1h").sign(this.key);
  }
}
