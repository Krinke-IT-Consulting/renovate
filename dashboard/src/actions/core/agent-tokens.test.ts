import path from "node:path";
import { randomBytes } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Client, Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import * as schema from "@/db/schema";
import { hashToken, verifyToken } from "@/mcp/tokens";
import { listAgentTokens, statusOf } from "@/queries/agent-tokens";
import { ActionError } from "../result";
import { createAgentTokenCore, revokeAgentTokenCore } from "./agent-tokens";

/** Agenten-Zugänge anlegen und widerrufen, gegen eine echte Postgres (DATABASE_URL, sonst übersprungen). */
const adminUrl = process.env.DATABASE_URL;
const migrationsFolder = path.join(process.cwd(), "drizzle");
const NOW = new Date("2026-12-23T10:00:00.000Z");
const DAY = 86_400_000;

describe("statusOf", () => {
  it("unterscheidet aktiv, abgelaufen und widerrufen", () => {
    expect(statusOf({ revokedAt: null, expiresAt: null }, NOW)).toBe("aktiv");
    expect(statusOf({ revokedAt: null, expiresAt: new Date(NOW.getTime() + DAY) }, NOW)).toBe("aktiv");
    expect(statusOf({ revokedAt: null, expiresAt: new Date(NOW.getTime() - 1) }, NOW)).toBe("abgelaufen");
    expect(statusOf({ revokedAt: NOW, expiresAt: new Date(NOW.getTime() + DAY) }, NOW)).toBe("widerrufen");
  });
});

describe.skipIf(!adminUrl)("Agenten-Zugänge (Postgres)", () => {
  const dbName = `dashboard_agent_tokens_${randomBytes(6).toString("hex")}`;
  let pool: Pool;
  let db: Db;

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
    pool = new Pool({ connectionString: url.toString(), max: 8 });
    db = drizzle(pool, { schema }) as Db;
  });

  afterAll(async () => {
    await pool?.end();
    await admin((c) => c.query(`drop database if exists "${dbName}" with (force)`));
  });

  beforeEach(async () => {
    await pool.query("truncate audit_log, agent_tokens, tenants cascade");
    await db.insert(schema.tenants).values({ name: "T" });
  });

  const deps = () => ({ db, now: () => NOW });
  const audit = async () =>
    (await db.select().from(schema.auditLog).orderBy(asc(schema.auditLog.createdAt), asc(schema.auditLog.id))).map(
      (a) => `${a.actor}|${a.action}|${a.target}`,
    );
  const create = (name: string, over: Partial<{ tier: unknown; validity: unknown }> = {}) =>
    createAgentTokenCore(deps(), { name, tier: 2, validity: "90", actor: "sascha", ...over });

  describe("createAgentTokenCore", () => {
    it("legt den Zugang an: nur Hash und Präfix gespeichert, Ablauf nach 90 Tagen, AuditLog mit Nutzer", async () => {
      const created = await create("renovate-verwalter");
      expect(created.token.startsWith("rnv_mcp_")).toBe(true);
      expect(created.expiresAt?.getTime()).toBe(NOW.getTime() + 90 * DAY);

      const [row] = await db.select().from(schema.agentTokens);
      expect(row!.name).toBe("renovate-verwalter");
      expect(row!.tier).toBe(2);
      expect(row!.tokenHash).toBe(hashToken(created.token));
      expect(row!.tokenPrefix).toBe(created.prefix);
      expect(row!.createdBy).toBe("sascha");
      // Der Klartext steht in keiner Spalte.
      expect(JSON.stringify(row)).not.toContain(created.token);

      const log = await audit();
      expect(log).toHaveLength(1);
      expect(log[0]).toMatch(/^sascha\|agent_token\.create\|agent:renovate-verwalter \(Stufe 2 \(mergen\), läuft ab /);
      expect(log.join("\n")).not.toContain(created.token);
    });

    it("Gültigkeit 30 und 365 Tage, unbegrenzt ohne Ablauf", async () => {
      expect((await create("a", { validity: "30" })).expiresAt?.getTime()).toBe(NOW.getTime() + 30 * DAY);
      expect((await create("b", { validity: "365" })).expiresAt?.getTime()).toBe(NOW.getTime() + 365 * DAY);
      const open = await create("c", { validity: "unlimited" });
      expect(open.expiresAt).toBeNull();
      expect((await audit()).at(-1)).toContain("läuft nicht ab");
    });

    it("der erzeugte Wert besteht die Token-Prüfung", async () => {
      const created = await create("prüfbar", { tier: 1 });
      const principal = await verifyToken(db, `Bearer ${created.token}`);
      expect(principal?.name).toBe("prüfbar");
      expect(principal?.tier).toBe(1);
    });

    it("Name schon vergeben: kein zweites Token, Meldung nennt den Grund, kein AuditLog", async () => {
      await create("doppelt");
      await expect(create("doppelt")).rejects.toThrow(/schon/);
      await expect(create("  doppelt  ")).rejects.toBeInstanceOf(ActionError);
      expect(await db.select().from(schema.agentTokens)).toHaveLength(1);
      expect(await audit()).toHaveLength(1);
    });

    it("der Name wird frei, wenn das Token widerrufen oder abgelaufen ist", async () => {
      await create("wiederverwendet");
      const [row] = await db.select().from(schema.agentTokens);
      await revokeAgentTokenCore(deps(), { tokenId: row!.id, actor: "sascha" });
      await expect(create("wiederverwendet")).resolves.toBeTruthy();
      expect(await db.select().from(schema.agentTokens)).toHaveLength(2);

      await create("abgelaufen", { validity: "30" });
      const later = { db, now: () => new Date(NOW.getTime() + 31 * DAY) };
      await expect(
        createAgentTokenCore(later, { name: "abgelaufen", tier: 0, validity: "30", actor: "sascha" }),
      ).resolves.toBeTruthy();
    });

    it("gleichzeitiges Anlegen desselben Namens: genau eines entsteht (Advisory-Lock)", async () => {
      const results = await Promise.allSettled(Array.from({ length: 6 }, () => create("parallel")));
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(await db.select().from(schema.agentTokens)).toHaveLength(1);
      expect(await audit()).toHaveLength(1);
    });

    it.each([
      ["", /Namen/],
      ["   ", /Namen/],
      ["a".repeat(65), /höchstens/],
      ["agent:admin", /unzulässig/],
      ["zeile\nzwei", /unzulässig/],
    ])("ungültiger Name %j wird abgelehnt", async (name, message) => {
      await expect(create(name)).rejects.toThrow(message);
      expect(await db.select().from(schema.agentTokens)).toHaveLength(0);
    });

    it("ungültige Stufe oder Gültigkeit wird abgelehnt", async () => {
      await expect(create("x", { tier: 4 })).rejects.toBeInstanceOf(ActionError);
      await expect(create("x", { tier: "2" })).rejects.toBeInstanceOf(ActionError);
      await expect(create("x", { validity: "7" })).rejects.toBeInstanceOf(ActionError);
      expect(await db.select().from(schema.agentTokens)).toHaveLength(0);
    });
  });

  describe("revokeAgentTokenCore", () => {
    it("widerruft, setzt Zeit und Nutzer, schreibt AuditLog; die Prüfung lehnt das Token danach ab", async () => {
      const created = await create("weg");
      const [row] = await db.select().from(schema.agentTokens);
      const state = await revokeAgentTokenCore(deps(), { tokenId: row!.id, actor: "sascha" });
      expect(state).toMatchObject({ status: "done", tone: "erfolg" });

      const [after] = await db.select().from(schema.agentTokens).where(eq(schema.agentTokens.id, row!.id));
      expect(after!.revokedAt?.getTime()).toBe(NOW.getTime());
      expect(after!.revokedBy).toBe("sascha");
      expect(await verifyToken(db, created.token)).toBeNull();
      expect((await audit()).at(-1)).toBe("sascha|agent_token.revoke|agent:weg");
    });

    it("zweiter Widerruf ist neutral und protokolliert nicht erneut", async () => {
      await create("einmal");
      const [row] = await db.select().from(schema.agentTokens);
      await revokeAgentTokenCore(deps(), { tokenId: row!.id, actor: "sascha" });
      const again = await revokeAgentTokenCore(deps(), { tokenId: row!.id, actor: "sascha" });
      expect(again).toMatchObject({ status: "done", tone: "neutral" });
      expect(await audit()).toHaveLength(2);
    });

    it("unbekannte oder ungültige ID wird abgelehnt", async () => {
      await expect(revokeAgentTokenCore(deps(), { tokenId: "x", actor: "s" })).rejects.toBeInstanceOf(ActionError);
      await expect(
        revokeAgentTokenCore(deps(), { tokenId: "00000000-0000-4000-8000-000000000000", actor: "s" }),
      ).rejects.toThrow(/Unbekannter/);
    });
  });

  describe("listAgentTokens", () => {
    it("liefert Status, aktive zuerst, und nie Hash oder Wert", async () => {
      await create("alt", { validity: "30" });
      await create("neu");
      const rows = await db.select().from(schema.agentTokens);
      await revokeAgentTokenCore(deps(), { tokenId: rows.find((r) => r.name === "neu")!.id, actor: "s" });
      await create("offen", { validity: "unlimited" });

      const list = await listAgentTokens(db, new Date(NOW.getTime() + 40 * DAY));
      expect(list.map((r) => `${r.name}:${r.status}`)).toEqual(["offen:aktiv", "alt:abgelaufen", "neu:widerrufen"]);
      expect(Object.keys(list[0]!)).not.toContain("tokenHash");
    });
  });
});
