import type { PoolConfig } from "pg";

export function getRequestsDbConfig(): PoolConfig {
  const connectionString = process.env.REQUESTS_DATABASE_URL?.trim();
  if (connectionString) {
    return { connectionString };
  }

  return {
    host: process.env.REQUESTS_DB_HOST ?? "localhost",
    port: Number(process.env.REQUESTS_DB_PORT ?? "5432"),
    user: process.env.REQUESTS_DB_USER ?? "requests_user",
    password: process.env.REQUESTS_DB_PASSWORD ?? "mozart-requests-local-only",
    database: process.env.REQUESTS_DB_NAME ?? "requetes",
  };
}

export function getRequestsPort(): number {
  return Number(process.env.PORT ?? "3000");
}

export function getContentTimeoutMs(): number {
  const parsed = Number(process.env.CONTENT_TIMEOUT_MS ?? "3000");
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 3000;
}
