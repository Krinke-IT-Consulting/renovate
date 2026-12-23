import path from "node:path";
import { randomBytes } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Client, Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import * as schema from "@/db/schema";
import {
  PlatformPermissionError,
  PlatformRejectedError,
  type ChangeRequestRefreshResult,
  type ChangeRequestState,
} from "@/platform";
import { closePullRequestCore, rebasePullRequestCore, type PullRequestPlatform } from "./pull-requests";

/**
 * Kern der PR-Aktionen gegen eine echte Postgres (DATABASE_URL, ohne die Variable übersprungen) mit
 * einer Fake-Plattform und einem Fake-CE-Client: kein Netzaufruf.
 */
const adminUrl = process.env.DATABASE_URL;
const migrationsFolder = path.join(process.cwd(), "drizzle");

type Fake = {
  live: ChangeRequestState;
  refresh: ChangeRequestRefreshResult;
  refreshError?: Error;
  closeError?: Error;
  stateError?: Error;
};

function fakePlatform() {
  const f: Fake = { live: { state: "open", mergedAt: null }, refresh: "requested" };
  const calls: string[] = [];
  const platform: PullRequestPlatform = {
    async getPullRequestState() {
      calls.push("state");
      if (f.stateError) throw f.stateError;
      return f.live;
    },
    async requestChangeRequestRefresh(_c, repo, number) {
      calls.push(`refresh ${repo.fullName}#${number}`);
      if (f.refreshError) throw f.refreshError;
      return f.refresh;
    },
    async closeChangeRequest(_c, repo, number) {
      calls.push(`close ${repo.fullName}#${number}`);
      if (f.closeError) throw f.closeError;
    },
  };
  return { platform, f, calls };
}

function fakeCe(fail = false) {
  const jobs: string[] = [];
  return {
    jobs,
    ce: {
      async addJob(fullName: string) {
        if (fail) throw new Error("ce down");
        jobs.push(fullName);
        return { change: "inserted" as const };
      },
    } as never,
  };
}

describe.skipIf(!adminUrl)("PR-Aktionen (Postgres)", () => {
  const dbName = `dashboard_prs_${randomBytes(6).toString("hex")}`;
  let pool: Pool;
  let db: Db;
  const repoIds: Record<string, string> = {};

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
    await pool.query("truncate audit_log, pull_requests, repositories, platform_connections, tenants cascade");
    const [tenant] = await db.insert(schema.tenants).values({ name: "T" }).returning();
    const [conn] = await db
      .insert(schema.platformConnections)
      .values({ tenantId: tenant!.id, platform: "github", ownerName: "o", installationId: 1 })
      .returning();
    const make = (key: string, over: Partial<typeof schema.repositories.$inferInsert> = {}) => ({
      connectionId: conn!.id,
      externalId: key,
      fullName: `o/${key}`,
      defaultBranch: "main",
      onboardingStatus: "onboarded" as const,
      ...over,
    });
    const rows = await db
      .insert(schema.repositories)
      .values([make("a"), make("archiviert", { archived: true })])
      .returning();
    for (const r of rows) repoIds[r.externalId] = r.id;
  });

  let counter = 0;
  async function addPr(repo: string, number: number, over: Partial<typeof schema.pullRequests.$inferInsert> = {}) {
    const [row] = await db
      .insert(schema.pullRequests)
      .values({
        repositoryId: repoIds[repo]!,
        number,
        title: `Update ${number}`,
        url: `https://example.test/o/${repo}/pull/${number}`,
        createdAt: new Date(Date.UTC(2026, 9, 1, 0, 0, counter++)),
        updatedAt: new Date(),
        ...over,
      })
      .returning();
    return row!.id;
  }
  const audit = async () =>
    (await db.select().from(schema.auditLog).orderBy(asc(schema.auditLog.createdAt), asc(schema.auditLog.id))).map(
      (a) => `${a.actor}|${a.action}|${a.target}`,
    );
  const stateOf = async (id: string) =>
    (await db.select().from(schema.pullRequests).where(eq(schema.pullRequests.id, id)))[0]!.state;

  describe("rebasePullRequestCore", () => {
    it("setzt das Häkchen, reiht einen Lauf ein und schreibt das AuditLog mit dem Auslöser", async () => {
      const id = await addPr("a", 1);
      const fake = fakePlatform();
      const ce = fakeCe();
      const state = await rebasePullRequestCore(
        { db, platform: fake.platform, ce: ce.ce },
        { pullRequestId: id, actor: "agent:bot" },
      );
      expect(state).toMatchObject({ status: "done", tone: "erfolg", link: { external: true, href: "https://example.test/o/a/pull/1" } });
      expect(fake.calls).toEqual(["state", "refresh o/a#1"]);
      expect(ce.jobs).toEqual(["o/a"]);
      expect(await audit()).toEqual(["agent:bot|pr.rebase|o/a #1", "agent:bot|job.trigger|o/a"]);
      expect(await stateOf(id)).toBe("open");
    });

    it("Häkchen schon gesetzt: nichts geändert, kein Lauf, Audit als Auslassung", async () => {
      const id = await addPr("a", 1);
      const fake = fakePlatform();
      fake.f.refresh = "already";
      const ce = fakeCe();
      const state = await rebasePullRequestCore({ db, platform: fake.platform, ce: ce.ce }, { pullRequestId: id, actor: "sascha" });
      expect(state).toMatchObject({ status: "done", tone: "neutral" });
      expect((state as { message: string }).message).toContain("schon angefordert");
      expect(ce.jobs).toEqual([]);
      expect(await audit()).toEqual(["sascha|pr.rebase.skipped|o/a #1"]);
    });

    it("Häkchen fehlt: Auslassung mit Meldung", async () => {
      const id = await addPr("a", 1);
      const fake = fakePlatform();
      fake.f.refresh = "unavailable";
      const state = await rebasePullRequestCore({ db, platform: fake.platform, ce: fakeCe().ce }, { pullRequestId: id, actor: "sascha" });
      expect(state).toMatchObject({ status: "done", tone: "warnung" });
      expect((state as { message: string }).message).toContain("Häkchen");
      expect(await audit()).toEqual(["sascha|pr.rebase.skipped|o/a #1"]);
    });

    it("inzwischen gemergt: kein Schreibaufruf, Stand gemergt gespeichert, Audit", async () => {
      const id = await addPr("a", 1);
      const fake = fakePlatform();
      fake.f.live = { state: "merged", mergedAt: "2026-10-03T08:00:00Z" };
      const ce = fakeCe();
      const state = await rebasePullRequestCore({ db, platform: fake.platform, ce: ce.ce }, { pullRequestId: id, actor: "sascha" });
      expect(state).toMatchObject({ status: "done", tone: "warnung" });
      expect((state as { message: string }).message).toContain("gemergt");
      expect(fake.calls).toEqual(["state"]);
      expect(ce.jobs).toEqual([]);
      expect(await stateOf(id)).toBe("merged");
      expect(await audit()).toEqual(["sascha|pr.rebase.skipped|o/a #1"]);
    });

    it("laut Datenbank nicht offen: keine Plattform-Anfrage, Audit", async () => {
      const id = await addPr("a", 1, { state: "closed" });
      const fake = fakePlatform();
      const state = await rebasePullRequestCore({ db, platform: fake.platform, ce: fakeCe().ce }, { pullRequestId: id, actor: "sascha" });
      expect(state).toMatchObject({ status: "done", tone: "warnung" });
      expect(fake.calls).toEqual([]);
      expect(await audit()).toEqual(["sascha|pr.rebase.skipped|o/a #1"]);
    });

    it("Plattform lehnt ab (fremder Branch): Fehler mit fester Meldung, Audit failed", async () => {
      const id = await addPr("a", 1);
      const fake = fakePlatform();
      fake.f.refreshError = new PlatformRejectedError("Das gilt nur für Update-PRs von Renovate.");
      const ce = fakeCe();
      const state = await rebasePullRequestCore({ db, platform: fake.platform, ce: ce.ce }, { pullRequestId: id, actor: "sascha" });
      expect(state).toEqual({ status: "error", message: "Das gilt nur für Update-PRs von Renovate." });
      expect(ce.jobs).toEqual([]);
      expect(await audit()).toEqual(["sascha|pr.rebase.failed|o/a #1"]);
    });

    it("Lauf lässt sich nicht einreihen: Warnung, Häkchen bleibt gesetzt, Audit pr.rebase", async () => {
      const id = await addPr("a", 1);
      const state = await rebasePullRequestCore(
        { db, platform: fakePlatform().platform, ce: fakeCe(true).ce },
        { pullRequestId: id, actor: "sascha" },
      );
      expect(state).toMatchObject({ status: "done", tone: "warnung" });
      expect((await audit())[0]).toBe("sascha|pr.rebase|o/a #1");
    });

    it("unbekannter PR und archiviertes Repo: Fehler mit Audit", async () => {
      const fake = fakePlatform();
      const unknown = await rebasePullRequestCore(
        { db, platform: fake.platform, ce: fakeCe().ce },
        { pullRequestId: "00000000-0000-4000-8000-000000000000", actor: "sascha" },
      );
      expect(unknown).toEqual({ status: "error", message: "Unbekannter Pull Request." });
      const id = await addPr("archiviert", 2);
      const arch = await rebasePullRequestCore({ db, platform: fake.platform, ce: fakeCe().ce }, { pullRequestId: id, actor: "sascha" });
      expect(arch.status).toBe("error");
      expect(fake.calls).toEqual([]);
      expect(await audit()).toEqual(["sascha|pr.rebase.failed|unbekannter PR", "sascha|pr.rebase.failed|o/archiviert #2"]);
    });
  });

  describe("closePullRequestCore", () => {
    it("schließt, speichert closed und schreibt das AuditLog", async () => {
      const id = await addPr("a", 1);
      const fake = fakePlatform();
      const state = await closePullRequestCore({ db, platform: fake.platform, ce: fakeCe().ce }, { pullRequestId: id, actor: "agent:bot" });
      expect(state).toMatchObject({ status: "done", tone: "erfolg", link: { external: true } });
      expect((state as { message: string }).message).toContain("nicht erneut");
      expect(fake.calls).toEqual(["state", "close o/a#1"]);
      expect(await stateOf(id)).toBe("closed");
      expect(await audit()).toEqual(["agent:bot|pr.close|o/a #1"]);
    });

    it("inzwischen gemergt: nichts geschlossen, Meldung nennt den Stand, Audit", async () => {
      const id = await addPr("a", 1);
      const fake = fakePlatform();
      fake.f.live = { state: "merged", mergedAt: "2026-10-03T08:00:00Z" };
      const state = await closePullRequestCore({ db, platform: fake.platform, ce: fakeCe().ce }, { pullRequestId: id, actor: "sascha" });
      expect(state).toMatchObject({ status: "done", tone: "warnung" });
      expect((state as { message: string }).message).toContain("gemergt");
      expect(fake.calls).toEqual(["state"]);
      expect(await stateOf(id)).toBe("merged");
      expect(await audit()).toEqual(["sascha|pr.close.skipped|o/a #1"]);
    });

    it("Rechtefehler der Plattform: Fehler, Stand bleibt offen, Audit failed", async () => {
      const id = await addPr("a", 1);
      const fake = fakePlatform();
      fake.f.closeError = new PlatformPermissionError("Der GitHub App fehlen Rechte.");
      const state = await closePullRequestCore({ db, platform: fake.platform, ce: fakeCe().ce }, { pullRequestId: id, actor: "sascha" });
      expect(state).toEqual({ status: "error", message: "Der GitHub App fehlen Rechte." });
      expect(await stateOf(id)).toBe("open");
      expect(await audit()).toEqual(["sascha|pr.close.failed|o/a #1"]);
    });

    it("Lesefehler bei der Live-Prüfung: Fehler ohne Schließen, Audit failed", async () => {
      const id = await addPr("a", 1);
      const fake = fakePlatform();
      fake.f.stateError = new Error("boom");
      const state = await closePullRequestCore({ db, platform: fake.platform, ce: fakeCe().ce }, { pullRequestId: id, actor: "sascha" });
      expect(state).toEqual({ status: "error", message: "Unerwarteter Fehler bei der PR-Aktion." });
      expect(fake.calls).toEqual(["state"]);
      expect(await audit()).toEqual(["sascha|pr.close.failed|o/a #1"]);
    });
  });
});
