import path from "node:path";
import { randomBytes } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { Client, Pool } from "pg";
import type { Db } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import * as schema from "@/db/schema";

/**
 * Wegwerf-Datenbank für die MCP-Tests (nur Tests): legt aus DATABASE_URL eine eigene Datenbank an,
 * migriert sie und räumt sie wieder weg.
 */
export async function createTestDb(prefix: string): Promise<{ db: Db; pool: Pool; drop: () => Promise<void> }> {
  const adminUrl = process.env.DATABASE_URL as string;
  const dbName = `${prefix}_${randomBytes(6).toString("hex")}`;
  const admin = async <T>(fn: (c: Client) => Promise<T>): Promise<T> => {
    const client = new Client({ connectionString: adminUrl });
    await client.connect();
    try {
      return await fn(client);
    } finally {
      await client.end();
    }
  };
  await admin((c) => c.query(`create database "${dbName}"`));
  const url = new URL(adminUrl);
  url.pathname = `/${dbName}`;
  await runMigrations({ databaseUrl: url.toString(), migrationsFolder: path.join(process.cwd(), "drizzle") });
  const pool = new Pool({ connectionString: url.toString(), max: 5 });
  const db = drizzle(pool, { schema }) as Db;
  return {
    db,
    pool,
    drop: async () => {
      await pool.end();
      await admin((c) => c.query(`drop database if exists "${dbName}" with (force)`));
    },
  };
}
