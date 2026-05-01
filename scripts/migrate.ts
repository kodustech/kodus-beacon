import "dotenv/config";
import { runner } from "node-pg-migrate";
import { Pool } from "pg";

function requireAdminDatabaseUrl(): string {
  const databaseUrl = process.env.ADMIN_DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("ADMIN_DATABASE_URL is required");
  }

  return databaseUrl;
}

async function runUp(databaseUrl: string): Promise<void> {
  await runner({
    databaseUrl,
    dir: "migrations",
    direction: "up",
    migrationsTable: "pgmigrations",
    singleTransaction: true,
  });
}

async function resetDev(databaseUrl: string): Promise<void> {
  const pool = new Pool({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    max: 1,
  });

  try {
    await pool.query("DROP SCHEMA public CASCADE");
    await pool.query("CREATE SCHEMA public");
    await pool.query("GRANT ALL ON SCHEMA public TO public");
  } finally {
    await pool.end();
  }

  await runUp(databaseUrl);
}

async function main(): Promise<void> {
  const command = process.argv[2] ?? "up";
  const databaseUrl = requireAdminDatabaseUrl();

  if (command === "up") {
    await runUp(databaseUrl);
    return;
  }

  if (command === "reset") {
    if (process.env.NODE_ENV === "production") {
      throw new Error("Refusing to reset database while NODE_ENV=production");
    }

    await resetDev(databaseUrl);
    return;
  }

  throw new Error(`Unknown migration command: ${command}`);
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
