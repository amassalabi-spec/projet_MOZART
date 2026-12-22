import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Pool } from "pg";

export function openDatabase(): Pool {
  const connectionString = process.env.CATALOG_DATABASE_URL;
  if (!connectionString) throw new Error("CATALOG_DATABASE_URL is required");
  return new Pool({ connectionString, connectionTimeoutMillis: 3000, statement_timeout: 5000 });
}

export async function migrate(pool: Pool) {
  const sql = await readFile(join(process.cwd(), "migrations/001_initial.sql"), "utf8");
  // Le fichier est idempotent et exécuté en une transaction implicite.
  await pool.query(sql);
}

if (require.main === module) {
  const pool = openDatabase();
  void migrate(pool).finally(() => pool.end());
}
