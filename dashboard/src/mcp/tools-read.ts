import { z } from "zod";
import { loadOverview } from "@/queries/overview";
import { listRepos } from "@/queries/repos";
import { loadRepoDetail } from "@/queries/repo-detail";
import { listOpenPullRequests, type PullRequestRow } from "@/queries/pull-requests";
import { listProblems, type ProblemRow } from "@/queries/problems";
import { JOBS_PAGE_SIZE, listJobs, type JobRow } from "@/queries/jobs";
import { loadSyncStamp } from "@/queries/sync";
import { preferredMergeMethod } from "@/merge/types";
import { ActionError } from "@/actions/result";
import type { CiStatus, UpdateType } from "@/domain/pull-requests";
import type { JobStatus } from "@/domain/status-tone";
import type { ProblemKind } from "@/domain/problems";
import type { OnboardingStatus } from "@/domain/repo-status";
import { repoField } from "./schemas";
import { defineTool, type ToolDefinition } from "./types";

/**
 * Werkzeuge der Stufe 0 (lesend). Sie rufen nur die Abfragen aus src/queries auf und schreiben
 * weder Daten noch AuditLog (Spec "Stufe 0 – Lesen").
 */

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);
const LOG_LIMIT = 4000;
const LIST_LIMIT_DEFAULT = 100;

const UPDATE_TYPES = ["major", "minor", "patch", "security", "digest", "lockfile", "other"] as const satisfies readonly UpdateType[];
const CI_STATUSES = ["success", "failure", "pending", "none"] as const satisfies readonly CiStatus[];
const JOB_STATUSES = ["queued", "running", "success", "failed"] as const satisfies readonly JobStatus[];
const PROBLEM_KINDS = [
  "config_error",
  "lockfile_failure",
  "job_failed",
  "stale_pr",
  "ci_red",
  "missing_build_check",
] as const satisfies readonly ProblemKind[];
const ONBOARDING = ["none", "pr_open", "onboarded", "disabled"] as const satisfies readonly OnboardingStatus[];

function prView(p: PullRequestRow, now: Date) {
  return {
    repo: p.repoFullName,
    number: p.number,
    title: p.title,
    url: p.url,
    updateType: p.updateType,
    packages: p.packageNames,
    ciStatus: p.ciStatus,
    automerge: p.automerge,
    createdAt: iso(p.createdAt),
    ageDays: Math.floor((now.getTime() - p.createdAt.getTime()) / 86_400_000),
    headSha: p.headSha,
    mergeMethod: preferredMergeMethod(p.mergeMethods),
  };
}

function prLine(v: ReturnType<typeof prView>): string {
  const packages = v.packages.length > 0 ? ` (${v.packages.slice(0, 3).join(", ")}${v.packages.length > 3 ? ", …" : ""})` : "";
  return `${v.repo} #${v.number} [${v.updateType}, CI ${v.ciStatus}${v.automerge ? ", Automerge" : ""}, ${v.ageDays} Tage] ${v.title}${packages} – Head ${v.headSha ?? "unbekannt"} – ${v.url}`;
}

function jobView(j: JobRow) {
  return {
    repo: j.repoFullName,
    trigger: j.trigger,
    status: j.status,
    startedAt: iso(j.startedAt),
    finishedAt: iso(j.finishedAt),
    durationMs: j.durationMs,
    reason: j.reason,
    artifactErrorCount: j.artifactErrorCount,
    logExcerpt: j.logExcerpt ? j.logExcerpt.slice(0, LOG_LIMIT) : null,
  };
}

function problemView(p: ProblemRow) {
  return {
    repo: p.repoFullName,
    kind: p.kind,
    message: p.message,
    firstSeenAt: iso(p.firstSeenAt),
    evidence: p.evidence,
  };
}

const limitField = z.number().int().min(1).max(200).default(LIST_LIMIT_DEFAULT).describe("Höchstzahl der Treffer (Standard 100).");

export const readTools: ToolDefinition[] = [
  defineTool({
    name: "get_overview",
    title: "Übersicht",
    description:
      "Lesend. Kennzahlen der Renovate-Plattform (Repos, onboardete Repos, offene PRs, Automerge-PRs, Läufe und fehlgeschlagene Läufe der letzten 7 Tage, offene Probleme) und der Abgleich-Stempel je Quelle (GitHub, Renovate). Ändert nichts.",
    tier: 0,
    kind: "read",
    input: z.object({}),
    async run({ deps }) {
      const [overview, sync] = await Promise.all([loadOverview(deps.db), loadSyncStamp(deps.db)]);
      const m = overview.metrics;
      const stamp = sync.map((s) => ({
        source: s.source,
        label: s.label,
        lastSuccessAt: iso(s.lastSuccessAt),
        lastError: s.lastError ? { at: iso(s.lastError.at), message: s.lastError.message } : null,
        partialErrorCount: s.partialErrorCount,
        pausedUntil: iso(s.pausedUntil),
      }));
      const syncText = stamp.map((s) => `${s.label}: ${s.lastSuccessAt ?? "noch kein Abgleich"}${s.lastError ? " (Fehler)" : ""}`).join("; ");
      return {
        text: `Repos: ${m.repos} (onboardet: ${m.onboarded}). Offene PRs: ${m.openPrs} (Automerge: ${m.automergePrs}). Läufe in 7 Tagen: ${m.jobs7d} (fehlgeschlagen: ${m.failedJobs7d}). Offene Probleme: ${m.openProblems}. Letzter Abgleich – ${syncText}.`,
        data: { metrics: m, sync: stamp },
      };
    },
  }),

  defineTool({
    name: "list_repos",
    title: "Repos auflisten",
    description:
      "Lesend. Repos mit Onboarding- und Build-Check-Status, Zustand, Zahl offener PRs und offenen Problemen. Filter: Namensausschnitt, Onboarding-Status, nur mit Problemen, nur eigene CI. Ändert nichts.",
    tier: 0,
    kind: "read",
    input: z.object({
      query: z.string().trim().max(100).optional().describe("Ausschnitt des Repo-Namens."),
      onboarding: z.array(z.enum(ONBOARDING)).optional().describe("Nur Repos mit diesem Onboarding-Status."),
      with_problems: z.boolean().optional().describe("Nur Repos mit mindestens einem offenen Problem."),
      own_ci: z.boolean().optional().describe('Nur Repos mit Markierung "eigene CI".'),
    }),
    async run({ deps }, args) {
      const rows = await listRepos(deps.db, {
        q: args.query || undefined,
        onboarding: args.onboarding?.length ? args.onboarding : undefined,
        problem: args.with_problems || undefined,
        ownCi: args.own_ci || undefined,
      });
      const repos = rows.map((r) => ({
        repo: r.fullName,
        archived: r.archived,
        onboarding: r.onboarding,
        buildCheck: r.buildCheck,
        ownCi: r.ownCi,
        health: r.health,
        openPrs: r.openPrs,
        securityPrs: r.securityPrs,
        majorPrs: r.majorPrs,
        openProblemKinds: r.openProblemKinds,
        jobActive: r.jobActive,
        lastJobAt: iso(r.lastJobAt),
        lastJobResult: r.lastJobResult,
        partialError: r.partialError,
      }));
      const lines = repos.map(
        (r) => `${r.repo}: ${r.health.label} (Onboarding ${r.onboarding}, Build-Check ${r.buildCheck}, offene PRs ${r.openPrs}, Probleme ${r.openProblemKinds.length})`,
      );
      return { text: repos.length ? lines.join("\n") : "Keine Repos gefunden.", data: { total: repos.length, repos } };
    },
  }),

  defineTool({
    name: "get_repo",
    title: "Repo-Details",
    description:
      "Lesend. Details eines Repos: Status, offene Update-PRs, offene Probleme, die letzten Läufe mit Logauszug und die Rollout-PRs (Onboarding, Build-Check). Ändert nichts.",
    tier: 0,
    kind: "read",
    input: z.object({ repo: repoField }),
    async run({ deps }, args) {
      const detail = await loadRepoDetail(deps.db, args.repo);
      if (!detail) throw new ActionError(`Unbekanntes Repo: ${args.repo}.`);
      const now = new Date();
      const data = {
        repo: detail.fullName,
        archived: detail.archived,
        removedAt: iso(detail.removedAt),
        onboarding: detail.onboarding,
        buildCheck: detail.buildCheck,
        ownCi: detail.ownCi,
        configPath: detail.configPath,
        dependencyDashboardUrl: detail.dependencyDashboardUrl,
        health: detail.health,
        lastJobAt: iso(detail.lastJobAt),
        lastJobResult: detail.lastJobResult,
        openPullRequests: detail.openPrs.map((p) => prView(p, now)),
        openProblems: detail.openProblems.map(problemView),
        resolvedProblemsLast30Days: detail.resolvedProblems,
        jobs: detail.jobs.map(jobView),
        rollouts: detail.rollouts.map((r) => ({
          kind: r.kind,
          status: r.status,
          prNumber: r.prNumber,
          prUrl: r.prUrl,
          createdAt: iso(r.createdAt),
        })),
      };
      return {
        text: `${detail.fullName}: ${detail.health.label}. Onboarding ${detail.onboarding}, Build-Check ${detail.buildCheck}. Offene PRs: ${detail.openPrs.length}, offene Probleme: ${detail.openProblems.length}, letzte Läufe: ${detail.jobs.length}.`,
        data,
      };
    },
  }),

  defineTool({
    name: "list_pull_requests",
    title: "Offene Update-PRs auflisten",
    description:
      "Lesend. Offene Update-PRs von Renovate mit Repo, Nummer, Titel, Link, Update-Typ, Paketen, CI-Status, Automerge, Alter und Head-Commit (head_sha, für merge_pull_request als expected_head_sha). Filter nach Repo, Update-Typ und CI-Status. Ändert nichts.",
    tier: 0,
    kind: "read",
    input: z.object({
      repo: repoField.optional(),
      types: z.array(z.enum(UPDATE_TYPES)).optional().describe("Nur diese Update-Typen."),
      ci: z.array(z.enum(CI_STATUSES)).optional().describe("Nur diese CI-Status, z. B. [\"failure\"] für rote PRs."),
      automerge: z.boolean().optional().describe("Nur PRs mit Automerge."),
      limit: limitField,
    }),
    async run({ deps }, args) {
      const rows = await listOpenPullRequests(deps.db, {
        repos: args.repo ? [args.repo] : undefined,
        types: args.types?.length ? args.types : undefined,
        ci: args.ci?.length ? args.ci : undefined,
        automerge: args.automerge || undefined,
      });
      const now = new Date();
      const views = rows.slice(0, args.limit).map((p) => prView(p, now));
      const more = rows.length > views.length ? `\n… ${rows.length - views.length} weitere nicht gezeigt (limit erhöhen oder filtern).` : "";
      return {
        text: views.length ? views.map(prLine).join("\n") + more : "Keine offenen Update-PRs für diesen Filter.",
        data: { total: rows.length, pullRequests: views },
      };
    },
  }),

  defineTool({
    name: "list_problems",
    title: "Offene Probleme auflisten",
    description:
      "Lesend. Offene Probleme der Repos (Konfigurationsfehler, fehlgeschlagene Läufe, Lockfile-Fehler, hängende PRs, rote CI, fehlender Build-Check), älteste zuerst, mit Beleg-Link. Filter nach Repo und Art. Ändert nichts.",
    tier: 0,
    kind: "read",
    input: z.object({
      repo: repoField.optional(),
      kinds: z.array(z.enum(PROBLEM_KINDS)).optional().describe("Nur diese Arten von Problemen."),
      limit: limitField,
    }),
    async run({ deps }, args) {
      const rows = await listProblems(deps.db, {
        state: "offen",
        repos: args.repo ? [args.repo] : undefined,
        kinds: args.kinds?.length ? args.kinds : undefined,
      });
      const views = rows.slice(0, args.limit).map(problemView);
      return {
        text: views.length
          ? views.map((p) => `${p.repo} [${p.kind}] ${p.message} (seit ${p.firstSeenAt})`).join("\n")
          : "Keine offenen Probleme für diesen Filter.",
        data: { total: rows.length, problems: views },
      };
    },
  }),

  defineTool({
    name: "list_jobs",
    title: "Läufe auflisten",
    description:
      "Lesend. Renovate-Läufe mit Status, Auslöser, Dauer und gespeichertem Logauszug (gekürzt auf 4000 Zeichen), neueste zuerst. Ohne Repo die letzten 7 Tage, mit Repo alle. Ändert nichts.",
    tier: 0,
    kind: "read",
    input: z.object({
      repo: repoField.optional(),
      status: z.array(z.enum(JOB_STATUSES)).optional().describe('Nur diese Status, z. B. ["failed"].'),
      page: z.number().int().min(1).default(1).describe("Seite ab 1."),
      page_size: z.number().int().min(1).max(JOBS_PAGE_SIZE).default(20).describe("Treffer je Seite, höchstens 50."),
    }),
    async run({ deps }, args) {
      const { rows, total } = await listJobs(deps.db, {
        repos: args.repo ? [args.repo] : undefined,
        status: args.status?.length ? args.status : undefined,
        allTime: Boolean(args.repo),
        page: args.page,
        pageSize: args.page_size,
      });
      const jobs = rows.map(jobView);
      return {
        text: jobs.length
          ? jobs
              .map((j) => `${j.repo} [${j.status}, ${j.trigger}] ${j.startedAt ?? "nicht gestartet"}${j.reason ? ` – ${j.reason}` : ""}${j.logExcerpt ? `\n${j.logExcerpt}` : ""}`)
              .join("\n---\n")
          : "Keine Läufe für diesen Filter.",
        data: { total, page: args.page, pageSize: args.page_size, jobs },
      };
    },
  }),
];
