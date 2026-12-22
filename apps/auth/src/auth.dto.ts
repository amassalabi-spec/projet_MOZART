import { BadRequestException } from "@nestjs/common";

export function credentials(body: unknown, signup: boolean) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new BadRequestException();
  const { email, password, displayName } = body as Record<string, unknown>;
  const normalized = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (normalized.length > 254 || !/^[^\s@\x00-\x1f]+@[^\s@\x00-\x1f]+\.[^\s@\x00-\x1f]+$/.test(normalized)
    || typeof password !== "string" || !password.length || password.length > 256
    || (signup && password.length < 8)
    || (displayName !== undefined && (typeof displayName !== "string"
      || displayName.trim().length > 100 || /[\x00-\x1f]/.test(displayName)))) {
    throw new BadRequestException("Données de compte invalides");
  }
  return { email: normalized, password, displayName: displayName?.trim() || null };
}
