import path from "node:path";
import { randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Client, Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import * as schema from "@/db/schema";
import {
  extractToken,
  generateToken,
  hashToken,
  TOKEN_PREFIX,
  TOKEN_PREFIX_DISPLAY_LENGTH,
  verifyToken,
} from "./tokens";

describe("generateToken", () => {
  it("erzeugt rnv_mcp_ plus 32 Zufallsbytes (base64url) mit Hash und Kurz-Präfix", () => {
    const g = generateToken();
    expect(g.token).toMatch(/^rnv_mcp_[A-Za-z0-9_-]{43}$/);
    expect(g.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(g.tokenHash).toBe(hashToken(g.token));
    expect(g.tokenPrefix).toHaveLength(TOKEN_PREFIX_DISPLAY_LENGTH);
    expect(g.token.startsWith(TOKEN_PREFIX + g.tokenPrefix)).toBe(true);
  });

  it("erzeugt jedes Mal einen anderen Wert", () => {
    expect(generateToken().token).not.toBe(generateToken().token);
  });

  it("hasht SHA-256 hex (bekannter Vektor)", () => {
    expect(hashToken("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("extractToken", () => {
  const { token } = generateToken();

  it("akzeptiert den Wert mit und ohne Bearer", () => {
    expect(extractToken(token)).toBe(token);
    expect(extractToken(`Bearer ${token}`)).toBe(token);
    expect(extractToken(`bearer   ${token} `)).toBe(token);
  });

  it("lehnt fehlende, leere und fremd aussehende Werte ab", () => {
    expect(extractToken(null)).toBeNull();
    expect(extractToken(undefined)).toBeNull();
    expect(extractToken("")).toBeNull();
    expect(extractToken("Bearer ")).toBeNull();
    expect(extractToken("Basic dXNlcjpwYXNz")).toBeNull();
    expect(extractToken(`Bearer ${token}x`)).toBeNull();
    expect(extractToken(`Bearer ${token.slice(1)}`)).toBeNull();
    expect(extractToken(`Bearer ${TOKEN_PREFIX}${"!".repeat(43)}`)).toBeNull();
  });
});

describe("verifyToken ohne Datenbank", () => {
  it("fragt bei unbrauchbarem Header die Datenbank gar nicht erst", async () => {
    const select = vi.fn();
    const db = { select, update: vi.fn() } as never;
    expect(await verifyToken(db, null)).toBeNull();
    expect(await verifyToken(db, "Bearer abc")).toBeNull();
    expect(select).not.toHaveBeenCalled();
  });

  describe("Datenbankfehler", () => {
    const spies: ReturnType<typeof vi.spyOn>[] = [];
    afterEach(() => {
      for (const s of spies.splice(0)) s.mockRestore();
    });

    it("lehnt ab und schreibt keinen Token-Wert in Log oder Fehler", async () => {
      const { token } = generateToken();
      const logged: unknown[][] = [];
      for (const m of ["log", "info", "warn", "error", "debug"] as const) {
        spies.push(vi.spyOn(console, m).mockImplementation((...a) => void logged.push(a)));
      }
      // Ein Treiberfehler, dessen Meldung den Header enthält, darf nicht durchsickern.
      const db = {
        select: () => {
          throw new Error(`Anfrage mit Authorization Bearer ${token} fehlgeschlagen`);
        },
        update: vi.fn(),
      } as never;

      const result = await verifyToken(db, `Bearer ${token}`);

      expect(result).toBeNull();
      expect(logged.length).toBeGreaterThan(0);
      expect(JSON.stringify(logged)).not.toContain(token);
      expect(JSON.stringify(logged)).not.toContain(hashToken(token));
    });
  });
});

const adminUrl = process.env.DATABASE_URL;
const migrationsFolder = path.join(process.cwd(), "drizzle");

describe.skipIf(!adminUrl)("verifyToken (Postgres)", () => {
  const dbName = `dashboard_tokens_${randomBytes(6).toString("hex")}`;
  let pool: Pool;
  let db: Db;
  let tenantId: string;

  async function admin<T>(fn: (c: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: adminUrl });
    await client.connect();
    try {
      return await fn(client);
    } finally {
      await client.end();
    }
  }

  beforeAll(async () => {
    await admin((c) => c.query(`create database "${dbName}"`));
    const url = new URL(adminUrl as string);
    url.pathname = `/${dbName}`;
    await runMigrations({ databaseUrl: url.toString(), migrationsFolder });
    pool = new Pool({ connectionString: url.toString(), max: 5 });
    db = drizzle(pool, { schema }) as Db;
  });

  afterAll(async () => {
    await pool?.end();
    await admin((c) => c.query(`drop database if exists "${dbName}" with (force)`));
  });

  beforeEach(async () => {
    await pool.query("truncate agent_tokens, tenants cascade");
    const [tenant] = await db.insert(schema.tenants).values({ name: "T" }).returning();
    tenantId = tenant!.id;
  });

  async function insertToken(over: Partial<typeof schema.agentTokens.$inferInsert> = {}) {
    const g = generateToken();
    const [row] = await db
      .insert(schema.agentTokens)
      .values({
        tenantId,
        name: "renovate-verwalter",
        tier: 1,
        tokenHash: g.tokenHash,
        tokenPrefix: g.tokenPrefix,
        createdBy: "sascha",
        expiresAt: new Date(Date.now() + 86_400_000),
        ...over,
      })
      .returning();
    return { token: g.token, id: row!.id };
  }

  const lastUsed = async (id: string) =>
    (await db.select().from(schema.agentTokens).where(eq(schema.agentTokens.id, id)))[0]!.lastUsedAt;

  it("nimmt ein gültiges Token mit und ohne Bearer an und liefert Name, Stufe und Auslöser", async () => {
    const { token, id } = await insertToken({ tier: 2 });
    const expected = { tokenId: id, tenantId, name: "renovate-verwalter", tier: 2, actor: "agent:renovate-verwalter" };
    expect(await verifyToken(db, `Bearer ${token}`)).toEqual(expected);
    expect(await verifyToken(db, token)).toEqual(expected);
  });

  it("nimmt ein unbegrenzt gültiges Token an (expires_at leer)", async () => {
    const { token } = await insertToken({ expiresAt: null });
    expect(await verifyToken(db, `Bearer ${token}`)).not.toBeNull();
  });

  it("lehnt ein unbekanntes Token ab", async () => {
    await insertToken();
    expect(await verifyToken(db, `Bearer ${generateToken().token}`)).toBeNull();
  });

  it("lehnt ein widerrufenes Token ab", async () => {
    const { token } = await insertToken({ revokedAt: new Date(), revokedBy: "sascha" });
    expect(await verifyToken(db, `Bearer ${token}`)).toBeNull();
  });

  it("lehnt ein abgelaufenes Token ab", async () => {
    const { token } = await insertToken({ expiresAt: new Date(Date.now() - 1000) });
    expect(await verifyToken(db, `Bearer ${token}`)).toBeNull();
  });

  it("setzt last_used_at beim ersten Zugriff und danach höchstens einmal je Minute", async () => {
    const { token, id } = await insertToken();
    expect(await lastUsed(id)).toBeNull();

    await verifyToken(db, token);
    const first = await lastUsed(id);
    expect(first).toBeInstanceOf(Date);

    await verifyToken(db, token);
    await verifyToken(db, token);
    expect((await lastUsed(id))?.getTime()).toBe(first!.getTime());

    // Älter als eine Minute: der nächste Zugriff schreibt neu.
    await db
      .update(schema.agentTokens)
      .set({ lastUsedAt: sql`now() - interval '2 minutes'` })
      .where(eq(schema.agentTokens.id, id));
    const stale = await lastUsed(id);
    await verifyToken(db, token);
    expect((await lastUsed(id))!.getTime()).toBeGreaterThan(stale!.getTime() + 60_000);
  });

  it("setzt last_used_at bei abgelehnten Tokens nicht", async () => {
    const { token, id } = await insertToken({ revokedAt: new Date() });
    await verifyToken(db, token);
    expect(await lastUsed(id)).toBeNull();
  });

  it("speichert keinen Klartext: weder token_hash noch token_prefix enthalten den Wert", async () => {
    const { token } = await insertToken();
    const [row] = await db.select().from(schema.agentTokens);
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row!.tokenHash).toBe(hashToken(token));
  });
});
