import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { MergePlatform } from "@/actions/core/merge";
import type { PullRequestPlatform } from "@/actions/core/pull-requests";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { PlatformRejectedError, type ChangeRequestRefreshResult, type ChangeRequestState, type MergeReadiness } from "@/platform";
import type { RolloutOutcome, RolloutRequest } from "@/rollout/types";
import { callTool } from "./registry";
import { createTestDb } from "./test-support";
import type { AgentTier } from "./tokens";
import type { ToolContext, ToolOutput } from "./types";

/**
 * Werkzeuge der Stufen 0 bis 3 gegen eine echte Postgres (DATABASE_URL, ohne die Variable
 * übersprungen) mit Fake-Plattform, Fake-CE-Client und Fake-Rollout: kein Netzaufruf.
 */
const adminUrl = process.env.DATABASE_URL;
const SHA = "a".repeat(40);

describe.skipIf(!adminUrl)("MCP-Werkzeuge (Postgres)", () => {
  let db: Db;
  let drop: () => Promise<void>;
  const repoIds: Record<string, string> = {};

  // Fakes, je Test neu gesetzt.
  let merges: { repo: string; number: number; sha: string; method: string }[];
  let readiness: Partial<MergeReadiness>;
  let live: ChangeRequestState;
  let refresh: ChangeRequestRefreshResult;
  let closeError: Error | undefined;
  let closed: string[];
  let ceJobs: string[];
  let rollouts: RolloutRequest[];
  let rolloutOutcome: RolloutOutcome;
  let platformCalls: number;

  const mergePlatform: MergePlatform = {
    async getMergeReadiness() {
      platformCalls++;
      return { state: "open", headSha: SHA, mergeable: true, ci: "success", methods: ["squash", "merge"], ...readiness };
    },
    async mergeChangeRequest(_c, repo, number, request) {
      merges.push({ repo: repo.fullName, number, sha: request.sha, method: request.method });
    },
  };
  const pullRequestPlatform: PullRequestPlatform = {
    async getPullRequestState() {
      platformCalls++;
      return live;
    },
    async requestChangeRequestRefresh() {
      return refresh;
    },
    async closeChangeRequest(_c, repo, number) {
      if (closeError) throw closeError;
      closed.push(`${repo.fullName}#${number}`);
    },
  };
  const ce = {
    async addJob(fullName: string) {
      ceJobs.push(fullName);
      return { change: "inserted" as const };
    },
  };

  function ctx(tier: AgentTier): ToolContext {
    return {
      principal: { tokenId: "t", tenantId: "x", name: "bot", tier, actor: "agent:bot" },
      deps: {
        db,
        mergePlatform: () => mergePlatform,
        pullRequestPlatform: () => pullRequestPlatform,
        ce: () => ce as never,
        rollout: () => ({
          async run(request: RolloutRequest) {
            rollouts.push(request);
            return rolloutOutcome;
          },
        }),
      },
    };
  }
  const call = (tier: AgentTier, name: string, args: unknown = {}): Promise<ToolOutput> => callTool(ctx(tier), name, args);

  const audit = async () =>
    (await db.select().from(schema.auditLog).orderBy(asc(schema.auditLog.createdAt), asc(schema.auditLog.id))).map(
      (a) => `${a.actor}|${a.action}|${a.target}`,
    );
  const prState = async (id: string) =>
    (await db.select().from(schema.pullRequests).where(eq(schema.pullRequests.id, id)))[0]!.state;

  beforeAll(async () => {
    const t = await createTestDb("dashboard_mcp_tools");
    db = t.db;
    drop = t.drop;
  });
  afterAll(async () => {
    await drop?.();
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
        updateType: "patch",
        ciStatus: "success",
        headSha: SHA,
        ...over,
      })
      .returning();
    return row!.id;
  }

  beforeEach(async () => {
    merges = [];
    readiness = {};
    live = { state: "open", mergedAt: null };
    refresh = "requested";
    closeError = undefined;
    closed = [];
    ceJobs = [];
    rollouts = [];
    rolloutOutcome = { status: "created", prUrl: "https://example.test/o/a/pull/9", prNumber: 9 };
    platformCalls = 0;

    await db.execute(
      sql`truncate audit_log, problems, renovate_jobs, pull_requests, repositories, platform_connections, tenants cascade`,
    );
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
      mergeMethods: ["squash", "merge"],
      ...over,
    });
    const rows = await db
      .insert(schema.repositories)
      .values([make("a"), make("b"), make("weg", { removedAt: new Date() })])
      .returning();
    for (const r of rows) repoIds[r.externalId] = r.id;
  });

  describe("Stufe 0: lesen", () => {
    it("list_pull_requests: rote PRs mit Repo, Nummer, Link und Head-Commit; Filter nach Repo und Typ", async () => {
      await addPr("a", 1, { ciStatus: "failure", headSha: "b".repeat(40) });
      await addPr("a", 2, { ciStatus: "success", updateType: "major" });
      await addPr("b", 3, { ciStatus: "failure", updateType: "minor" });
      await addPr("a", 4, { ciStatus: "failure", state: "merged" });

      const red = await call(0, "list_pull_requests", { ci: ["failure"] });
      expect(red.isError).toBeUndefined();
      const prs = (red.data as { pullRequests: { repo: string; number: number; url: string; headSha: string; mergeMethod: string }[] }).pullRequests;
      expect(prs.map((p) => `${p.repo}#${p.number}`).sort()).toEqual(["o/a#1", "o/b#3"]);
      expect(prs.find((p) => p.number === 1)).toMatchObject({
        url: "https://example.test/o/a/pull/1",
        headSha: "b".repeat(40),
        mergeMethod: "squash",
      });
      expect(red.text).toContain("o/a #1");

      const onlyA = await call(0, "list_pull_requests", { repo: "o/a", types: ["major"] });
      expect((onlyA.data as { total: number }).total).toBe(1);
    });

    it("list_jobs: letzter Job eines Repos mit Status und Logauszug; list_problems nennt das Problem", async () => {
      await db.insert(schema.renovateJobs).values({
        repositoryId: repoIds.a!,
        ceJobId: "job-1",
        trigger: "manual",
        status: "failed",
        startedAt: new Date(Date.now() - 3 * 86_400_000 * 10),
        logExcerpt: "ERROR lockfile kaputt",
      });
      await db.insert(schema.problems).values({
        repositoryId: repoIds.a!,
        kind: "job_failed",
        dedupeKey: "job-1",
        message: "Lauf fehlgeschlagen",
      });
      const jobs = await call(0, "list_jobs", { repo: "o/a", status: ["failed"] });
      expect(jobs.text).toContain("ERROR lockfile kaputt");
      expect((jobs.data as { jobs: { status: string }[] }).jobs[0]).toMatchObject({ status: "failed", repo: "o/a" });
      const probs = await call(0, "list_problems", { repo: "o/a", kinds: ["job_failed"] });
      expect((probs.data as { problems: { kind: string }[] }).problems).toHaveLength(1);
    });

    it("get_overview, list_repos und get_repo liefern Daten; ein unbekanntes Repo ist ein Fehler", async () => {
      await addPr("a", 1);
      const overview = await call(0, "get_overview");
      expect((overview.data as { metrics: { openPrs: number } }).metrics.openPrs).toBe(1);
      expect((overview.data as { sync: unknown[] }).sync).toHaveLength(2);

      const repos = await call(0, "list_repos", { query: "o/" });
      expect((repos.data as { repos: { repo: string }[] }).repos.map((r) => r.repo)).toEqual(["o/a", "o/b"]);

      const detail = await call(0, "get_repo", { repo: "o/a" });
      expect((detail.data as { openPullRequests: unknown[] }).openPullRequests).toHaveLength(1);
      expect(await call(0, "get_repo", { repo: "o/gibtsnicht" })).toMatchObject({ isError: true });
    });

    it("Lesen schreibt kein AuditLog", async () => {
      await addPr("a", 1);
      for (const [name, args] of [
        ["get_overview", {}],
        ["list_repos", {}],
        ["get_repo", { repo: "o/a" }],
        ["list_pull_requests", {}],
        ["list_problems", {}],
        ["list_jobs", {}],
      ] as const) {
        await call(0, name, args);
      }
      expect(await audit()).toEqual([]);
    });
  });

  describe("Stufe 1: anstoßen", () => {
    it("trigger_run: Job eingereiht, AuditLog job.trigger mit Agenten-Auslöser", async () => {
      const out = await call(1, "trigger_run", { repo: "o/a" });
      expect(out.isError).toBeUndefined();
      expect(out.text).toContain("Lauf eingereiht");
      expect(ceJobs).toEqual(["o/a"]);
      expect(await audit()).toEqual(["agent:bot|job.trigger|o/a"]);
    });

    it("trigger_run: unbekanntes und entferntes Repo werden abgelehnt, ohne CE-Aufruf", async () => {
      expect(await call(1, "trigger_run", { repo: "o/gibtsnicht" })).toMatchObject({ isError: true });
      expect(await call(1, "trigger_run", { repo: "o/weg" })).toMatchObject({ isError: true });
      expect(ceJobs).toEqual([]);
      expect(await audit()).toEqual([]);
    });

    it("rebase_pull_request: Häkchen, Lauf und AuditLog pr.rebase", async () => {
      await addPr("a", 1);
      const out = await call(1, "rebase_pull_request", { repo: "o/a", number: 1 });
      expect(out.isError).toBeUndefined();
      expect(out.text).toContain("Neuaufbau");
      expect(ceJobs).toEqual(["o/a"]);
      expect(await audit()).toEqual(["agent:bot|pr.rebase|o/a #1", "agent:bot|job.trigger|o/a"]);
    });

    it("rebase_pull_request: schon geschlossener oder fremder PR ist unbekannt", async () => {
      await addPr("a", 1, { state: "closed" });
      expect(await call(1, "rebase_pull_request", { repo: "o/a", number: 1 })).toMatchObject({ isError: true });
      expect(await call(1, "rebase_pull_request", { repo: "o/a", number: 99 })).toMatchObject({ isError: true });
      expect(platformCalls).toBe(0);
      expect(await audit()).toEqual([]);
    });
  });

  describe("Stufe 2: merge_pull_request", () => {
    const args = (number: number, sha = SHA) => ({ repo: "o/a", number, expected_head_sha: sha });

    it("Patch mit Stufe 2: gemergt, Link in der Antwort, AuditLog pr.merge", async () => {
      const id = await addPr("a", 1);
      const out = await call(2, "merge_pull_request", args(1));
      expect(out.isError).toBeUndefined();
      expect(out.text).toContain("gemergt");
      expect(out.text).toContain("https://example.test/o/a/pull/1");
      expect(merges).toEqual([{ repo: "o/a", number: 1, sha: SHA, method: "squash" }]);
      expect(await prState(id)).toBe("merged");
      expect(await audit()).toEqual(["agent:bot|pr.merge|o/a #1"]);
    });

    it("Major mit Stufe 2: abgelehnt mit Hinweis auf Stufe 3, ohne Plattform-Aufruf, Auslassung im Audit", async () => {
      const id = await addPr("a", 1, { updateType: "major" });
      const out = await call(2, "merge_pull_request", args(1));
      expect(out.isError).toBe(true);
      expect(out.text).toContain("Stufe 3");
      expect(platformCalls).toBe(0);
      expect(merges).toEqual([]);
      expect(await prState(id)).toBe("open");
      expect(await audit()).toEqual(["agent:bot|pr.merge.skipped|o/a #1 (tier)"]);
    });

    it("Sicherheits-PR mit Stufe 2 abgelehnt, mit Stufe 3 gemergt", async () => {
      await addPr("a", 1, { updateType: "security" });
      expect((await call(2, "merge_pull_request", args(1))).isError).toBe(true);
      const out = await call(3, "merge_pull_request", args(1));
      expect(out.isError).toBeUndefined();
      expect(merges).toHaveLength(1);
    });

    it("Major mit Stufe 3: gemergt", async () => {
      await addPr("a", 1, { updateType: "major" });
      const out = await call(3, "merge_pull_request", args(1));
      expect(out.isError).toBeUndefined();
      expect(await audit()).toEqual(["agent:bot|pr.merge|o/a #1"]);
    });

    it("veralteter Head-Commit: nicht gemergt, Meldung sagt, dass sich der PR geändert hat", async () => {
      const id = await addPr("a", 1);
      const out = await call(2, "merge_pull_request", args(1, "c".repeat(40)));
      expect(out.isError).toBe(true);
      expect(out.text).toContain("geändert");
      expect(out.text).toContain("list_pull_requests");
      expect(out.text).not.toContain("Ansicht");
      expect(merges).toEqual([]);
      expect(await prState(id)).toBe("open");
      expect(await audit()).toEqual(["agent:bot|pr.merge.skipped|o/a #1 (changed)"]);
    });

    it("rote CI laut Live-Prüfung: nicht gemergt", async () => {
      await addPr("a", 1);
      readiness = { ci: "failure" };
      const out = await call(2, "merge_pull_request", args(1));
      expect(out.isError).toBe(true);
      expect(out.text).toContain("nicht grün");
      expect(merges).toEqual([]);
    });

    it("fremder PR (unbekannte Nummer, anderes Repo, geschlossen): unbekanntes Ziel", async () => {
      await addPr("b", 5);
      await addPr("a", 6, { state: "closed" });
      for (const a of [args(5), args(6), args(77)]) {
        const out = await call(3, "merge_pull_request", a);
        expect(out.isError).toBe(true);
        expect(out.text).toContain("Unbekanntes Ziel");
      }
      expect(platformCalls).toBe(0);
    });

    it("Repo ohne bekannte Merge-Methode: abgelehnt, bevor die Plattform gefragt wird", async () => {
      await db.update(schema.repositories).set({ mergeMethods: [] }).where(eq(schema.repositories.id, repoIds.a!));
      await addPr("a", 1);
      const out = await call(2, "merge_pull_request", args(1));
      expect(out.isError).toBe(true);
      expect(out.text).toContain("Merge-Methoden");
      expect(platformCalls).toBe(0);
    });

    it("ungültiger Commit-Hash wird abgelehnt", async () => {
      await addPr("a", 1);
      const out = await call(2, "merge_pull_request", args(1, "kein-hash"));
      expect(out.isError).toBe(true);
      expect(platformCalls).toBe(0);
    });
  });

  describe("Stufe 3: eingreifen", () => {
    it("merge_all_green: wählt grüne Patch- und Minor-PRs selbst, nennt gemergte und übersprungene", async () => {
      await addPr("a", 1);
      await addPr("a", 2, { updateType: "minor" });
      await addPr("a", 3, { updateType: "major" });
      await addPr("a", 4, { ciStatus: "failure" });
      const out = await call(3, "merge_all_green");
      expect(out.isError).toBeUndefined();
      expect(out.text).toContain("2 PRs gemergt");
      expect(merges.map((m) => m.number).sort()).toEqual([1, 2]);
      const log = await audit();
      expect(log[0]).toBe("agent:bot|pr.merge_bulk|2 PRs in 1 Repo");
      expect(log.slice(1).sort()).toEqual(["agent:bot|pr.merge|o/a #1", "agent:bot|pr.merge|o/a #2"]);
    }, 15_000);

    it("merge_all_green ohne Kandidaten: nichts zu tun", async () => {
      const out = await call(3, "merge_all_green");
      expect(out.isError).toBeUndefined();
      expect(out.text).toContain("keine PRs");
    });

    it("close_pull_request: geschlossen, Stand gespeichert, AuditLog pr.close", async () => {
      const id = await addPr("a", 1, { updateType: "major" });
      const out = await call(3, "close_pull_request", { repo: "o/a", number: 1 });
      expect(out.isError).toBeUndefined();
      expect(out.text).toContain("nicht erneut vor");
      expect(closed).toEqual(["o/a#1"]);
      expect(await prState(id)).toBe("closed");
      expect(await audit()).toEqual(["agent:bot|pr.close|o/a #1"]);
    });

    it("close_pull_request: kein Update-PR (Plattform lehnt ab) oder unbekannt: nichts geändert", async () => {
      const id = await addPr("a", 1);
      closeError = new PlatformRejectedError("Das ist kein Update-PR von Renovate.");
      const rejected = await call(3, "close_pull_request", { repo: "o/a", number: 1 });
      expect(rejected.isError).toBe(true);
      expect(await prState(id)).toBe("open");
      expect(await audit()).toEqual(["agent:bot|pr.close.failed|o/a #1"]);

      const unknown = await call(3, "close_pull_request", { repo: "o/a", number: 42 });
      expect(unknown.isError).toBe(true);
      expect(unknown.text).toContain("Unbekanntes Ziel");
    });

    it("trigger_all_runs: Läufe für alle onboardeten Repos, AuditLog job.trigger_all", async () => {
      const out = await call(3, "trigger_all_runs");
      expect(out.isError).toBeUndefined();
      expect(ceJobs.sort()).toEqual(["o/a", "o/b"]);
      expect(await audit()).toEqual(["agent:bot|job.trigger_all|2 Repos angestoßen"]);
    });

    it("onboard_repo und rollout_build_check: Rollout mit Art und Agenten-Auslöser, Link zum PR", async () => {
      const onboard = await call(3, "onboard_repo", { repo: "o/a" });
      expect(onboard.text).toContain("Onboarding-PR #9");
      expect(onboard.text).toContain("https://example.test/o/a/pull/9");
      const build = await call(3, "rollout_build_check", { repo: "o/b" });
      expect(build.text).toContain("Build-Check-PR #9");
      expect(rollouts).toEqual([
        { repositoryId: repoIds.a, kind: "onboarding", actor: "agent:bot" },
        { repositoryId: repoIds.b, kind: "build_check", actor: "agent:bot" },
      ]);
      expect(await call(3, "onboard_repo", { repo: "o/gibtsnicht" })).toMatchObject({ isError: true });
      expect(rollouts).toHaveLength(2);
    });

    it("rollout_build_check: Fehler der Rollout-Logik wird zum Werkzeugfehler", async () => {
      rolloutOutcome = { status: "failed", message: "Die Plattform lehnt ab." };
      const out = await call(3, "rollout_build_check", { repo: "o/a" });
      expect(out).toMatchObject({ isError: true, text: "Die Plattform lehnt ab." });
    });

    it("set_own_ci: setzt und hebt auf, AuditLog repo.own_ci mit Agenten-Auslöser", async () => {
      const on = await call(3, "set_own_ci", { repo: "o/a", value: true });
      expect(on.text).toContain("eigene CI");
      const [row] = await db.select().from(schema.repositories).where(eq(schema.repositories.id, repoIds.a!));
      expect(row!.ownCi).toBe(true);
      await call(3, "set_own_ci", { repo: "o/a", value: false });
      expect(await audit()).toEqual([
        "agent:bot|repo.own_ci|o/a: eigene CI an",
        "agent:bot|repo.own_ci|o/a: eigene CI aus",
      ]);
    });

    it("Werkzeuge der Stufe 3 sind mit Stufe 2 gesperrt, ohne Wirkung", async () => {
      await addPr("a", 1);
      for (const [name, args] of [
        ["merge_all_green", {}],
        ["close_pull_request", { repo: "o/a", number: 1 }],
        ["trigger_all_runs", {}],
        ["onboard_repo", { repo: "o/a" }],
        ["rollout_build_check", { repo: "o/a" }],
        ["set_own_ci", { repo: "o/a", value: true }],
      ] as const) {
        const out = await call(2, name, args);
        expect(out.isError, name).toBe(true);
        expect(out.text, name).toContain("Stufe 3");
      }
      expect(await audit()).toEqual([]);
      expect(ceJobs).toEqual([]);
      expect(rollouts).toEqual([]);
    });
  });
});
