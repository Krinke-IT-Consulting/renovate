import { z } from "zod";
import { mergeAllGreenCore, mergePullRequestCore } from "@/actions/core/merge";
import { triggerAllRunsCore, triggerRepoRunCore } from "@/actions/core/jobs";
import { closePullRequestCore, rebasePullRequestCore } from "@/actions/core/pull-requests";
import { runRolloutCore } from "@/actions/core/rollout";
import { setOwnCiCore } from "@/actions/core/repos";
import { writeAudit } from "@/actions/audit";
import { ActionError } from "@/actions/result";
import { BULK_MERGE_TYPES, preferredMergeMethod } from "@/merge/types";
import { listBulkMergeCandidates } from "@/queries/merge";
import { findOpenUpdatePr, findRepo, type KnownPullRequest } from "./lookup";
import { fromActionState, fromBulkResult, fromMergeOutcome } from "./output";
import { prNumberField, repoField } from "./schemas";
import { defineTool, type ToolContext, type ToolDefinition } from "./types";

/**
 * Werkzeuge der Stufen 1 bis 3. Sie rufen ausschließlich die vorhandene Kernlogik der Server Actions
 * auf, mit `agent:<Name>` als Auslöser (design.md Entscheidung 6); AuditLog und Live-Prüfungen sind
 * dieselben wie in der Oberfläche. Ziele werden über Repo und Nummer in der Datenbank gesucht
 * (Spec "Nur bekannte Update-PRs und Repos").
 */

async function requireRepo(ctx: ToolContext, fullName: string) {
  const repo = await findRepo(ctx.deps.db, fullName);
  if (!repo) throw new ActionError(`Unbekanntes Ziel: Das Repo ${fullName} führt das Dashboard nicht.`);
  return repo;
}

async function requirePr(ctx: ToolContext, repo: string, number: number): Promise<KnownPullRequest> {
  const pr = await findOpenUpdatePr(ctx.deps.db, repo, number);
  if (!pr) {
    throw new ActionError(`Unbekanntes Ziel: Für ${repo} #${number} kennt das Dashboard keinen offenen Update-PR.`);
  }
  return pr;
}

const MERGE_TYPES: readonly string[] = BULK_MERGE_TYPES;

export const writeTools: ToolDefinition[] = [
  defineTool({
    name: "trigger_run",
    title: "Renovate-Lauf für ein Repo anstoßen",
    description:
      "Ändernd (Stufe 1). Reiht einen Renovate-Lauf für ein onboardetes Repo in Renovate CE ein; wartet oder läuft schon einer, bleibt es dabei. Schreibt einen AuditLog-Eintrag.",
    tier: 1,
    kind: "change",
    input: z.object({ repo: repoField }),
    async run(ctx, args) {
      const repo = await requireRepo(ctx, args.repo);
      const state = await triggerRepoRunCore(
        { db: ctx.deps.db, ce: ctx.deps.ce(), actor: ctx.principal.actor },
        repo.id,
      );
      return fromActionState(state);
    },
  }),

  defineTool({
    name: "rebase_pull_request",
    title: "Update-PR neu aufbauen lassen",
    description:
      "Ändernd (Stufe 1). Lässt Renovate den offenen Update-PR neu aufbauen: setzt das Rebase-Häkchen im PR-Text und reiht einen Lauf für das Repo ein. ACHTUNG: Renovate baut den Branch dabei neu auf und verwirft Commits, die jemand auf den Renovate-Branch gepusht hat (etwa Reparaturen eines Projekt-Agenten). Schreibt einen AuditLog-Eintrag.",
    tier: 1,
    kind: "change",
    input: z.object({ repo: repoField, number: prNumberField }),
    async run(ctx, args) {
      const pr = await requirePr(ctx, args.repo, args.number);
      const state = await rebasePullRequestCore(
        { db: ctx.deps.db, platform: ctx.deps.pullRequestPlatform(), ce: ctx.deps.ce() },
        { pullRequestId: pr.id, actor: ctx.principal.actor },
      );
      return fromActionState(state);
    },
  }),

  defineTool({
    name: "merge_pull_request",
    title: "Update-PR mergen",
    description:
      "Ändernd (ab Stufe 2). Mergt einen offenen Update-PR nach derselben Live-Prüfung wie die Oberfläche (CI grün, konfliktfrei, Branch-Schutz, Head-Commit unverändert). expected_head_sha ist der head_sha aus list_pull_requests; hat sich der PR geändert, wird nicht gemergt. Mit Stufe 2 nur Patch und Minor, mit Stufe 3 jeder Update-Typ (Major, Sicherheit, ...). Schreibt einen AuditLog-Eintrag.",
    tier: 2,
    kind: "change",
    input: z.object({
      repo: repoField,
      number: prNumberField,
      expected_head_sha: z
        .string()
        .trim()
        .regex(/^[0-9a-f]{7,64}$/i, "Erwartet einen Commit-Hash (hex).")
        .describe("Head-Commit, den der Agent geprüft hat (head_sha aus list_pull_requests)."),
    }),
    async run(ctx, args) {
      const pr = await requirePr(ctx, args.repo, args.number);
      if (ctx.principal.tier < 3 && !MERGE_TYPES.includes(pr.updateType)) {
        // Wie die übrigen Auslassungen im AuditLog sichtbar; scheitert der Eintrag, bleibt die Ablehnung gültig.
        await writeAudit(ctx.deps.db, {
          actor: ctx.principal.actor,
          action: "pr.merge.skipped",
          target: `${pr.repoFullName} #${pr.number} (tier)`,
        }).catch(() => console.error("Audit-Eintrag pr.merge.skipped konnte nicht geschrieben werden."));
        throw new ActionError(
          `${pr.repoFullName} #${pr.number} ist ein Update vom Typ ${pr.updateType}. Mit Stufe ${ctx.principal.tier} sind nur Patch und Minor erlaubt; für andere Typen braucht das Token Stufe 3. Es wurde nichts gemergt.`,
        );
      }
      const method = preferredMergeMethod(pr.mergeMethods);
      if (!method) {
        throw new ActionError(
          `Für ${pr.repoFullName} sind keine Merge-Methoden bekannt (das Repo erlaubt keine oder der Abgleich konnte sie nicht lesen). Es wurde nichts gemergt.`,
        );
      }
      const outcome = await mergePullRequestCore(
        { db: ctx.deps.db, platform: ctx.deps.mergePlatform() },
        { pullRequestId: pr.id, expectedSha: args.expected_head_sha, expectedMethod: method, actor: ctx.principal.actor },
      );
      return fromMergeOutcome(outcome);
    },
  }),

  defineTool({
    name: "merge_all_green",
    title: "Alle grünen Patch- und Minor-PRs mergen",
    description:
      "Einschneidend (Stufe 3). Löst den Sammel-Merge aus: Das Dashboard wählt selbst alle offenen Patch- und Minor-PRs mit grüner CI (höchstens 20, nacheinander, bis etwa 45 Sekunden) und mergt sie nach der Live-Prüfung. Die Antwort nennt gemergte und übersprungene PRs mit Grund und wie viele nicht versucht wurden. Schreibt AuditLog-Einträge.",
    tier: 3,
    kind: "destructive",
    input: z.object({}),
    async run(ctx) {
      const { targets } = await listBulkMergeCandidates(ctx.deps.db);
      const result = await mergeAllGreenCore(
        { db: ctx.deps.db, platform: ctx.deps.mergePlatform() },
        { targets, actor: ctx.principal.actor },
      );
      return fromBulkResult(result);
    },
  }),

  defineTool({
    name: "close_pull_request",
    title: "Update-PR schließen",
    description:
      "Einschneidend (Stufe 3). Schließt einen offenen Update-PR von Renovate, ohne zu mergen. Renovate schlägt diese Version danach nicht erneut vor. Nur PRs mit Renovate-Branch, die das Dashboard kennt. Schreibt einen AuditLog-Eintrag.",
    tier: 3,
    kind: "destructive",
    input: z.object({ repo: repoField, number: prNumberField }),
    async run(ctx, args) {
      const pr = await requirePr(ctx, args.repo, args.number);
      const state = await closePullRequestCore(
        { db: ctx.deps.db, platform: ctx.deps.pullRequestPlatform(), ce: ctx.deps.ce() },
        { pullRequestId: pr.id, actor: ctx.principal.actor },
      );
      return fromActionState(state);
    },
  }),

  defineTool({
    name: "trigger_all_runs",
    title: "Renovate-Läufe für alle Repos anstoßen",
    description:
      "Einschneidend (Stufe 3). Reiht für alle onboardeten Repos einen Renovate-Lauf ein (Last auf Renovate CE und die Plattform). Wartet oder läuft schon einer, bleibt es dabei. Schreibt einen AuditLog-Eintrag.",
    tier: 3,
    kind: "destructive",
    input: z.object({}),
    async run(ctx) {
      const state = await triggerAllRunsCore({ db: ctx.deps.db, ce: ctx.deps.ce(), actor: ctx.principal.actor });
      return fromActionState(state);
    },
  }),

  defineTool({
    name: "onboard_repo",
    title: "Onboarding-PR anlegen",
    description:
      "Einschneidend (Stufe 3). Legt im Repo einen Onboarding-PR mit der Renovate-Konfiguration an (neuer Branch und PR auf der Plattform). Gibt es schon einen offenen, entsteht kein zweiter. Schreibt AuditLog und Rollout-Eintrag.",
    tier: 3,
    kind: "destructive",
    input: z.object({ repo: repoField }),
    async run(ctx, args) {
      const repo = await requireRepo(ctx, args.repo);
      const state = await runRolloutCore({ service: ctx.deps.rollout(), actor: ctx.principal.actor }, repo.id, "onboarding");
      return fromActionState(state);
    },
  }),

  defineTool({
    name: "rollout_build_check",
    title: "Build-Check ausrollen",
    description:
      "Einschneidend (Stufe 3). Legt im Repo einen PR mit der Aufrufdatei des Build-Checks an (neuer Branch und PR auf der Plattform). Gibt es schon einen offenen, entsteht kein zweiter. Schreibt AuditLog und Rollout-Eintrag.",
    tier: 3,
    kind: "destructive",
    input: z.object({ repo: repoField }),
    async run(ctx, args) {
      const repo = await requireRepo(ctx, args.repo);
      const state = await runRolloutCore({ service: ctx.deps.rollout(), actor: ctx.principal.actor }, repo.id, "build_check");
      return fromActionState(state);
    },
  }),

  defineTool({
    name: "set_own_ci",
    title: 'Markierung "eigene CI" setzen oder aufheben',
    description:
      'Einschneidend (Stufe 3). Setzt (value true) oder hebt auf (value false) die Markierung "eigene CI" eines Repos. Mit der Markierung verlangt das Dashboard keinen Build-Check mehr und löst ein offenes Problem dazu. Schreibt einen AuditLog-Eintrag.',
    tier: 3,
    kind: "destructive",
    input: z.object({ repo: repoField, value: z.boolean().describe("true setzt die Markierung, false hebt sie auf.") }),
    async run(ctx, args) {
      const repo = await requireRepo(ctx, args.repo);
      const state = await setOwnCiCore({ db: ctx.deps.db, actor: ctx.principal.actor }, repo.id, args.value);
      return fromActionState(state);
    },
  }),
];
