import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import { platformConnections, pullRequests, repositories } from "@/db/schema";
import {
  PlatformApiError,
  PlatformPermissionError,
  PlatformRejectedError,
  RateLimitPause,
  type PlatformAdapter,
} from "@/platform";
import { formatTime } from "@/lib/format";
import { writeAudit } from "../audit";
import { ActionError, done, failed, type ActionState } from "../result";
import { triggerRepoRunCore, type JobDeps } from "./jobs";

/**
 * PRs neu aufbauen lassen und schließen (Change agent-mcp-zugang, design.md Entscheidung 7). Reine
 * Logik mit eingespritzter Plattform und Datenbank; die Server Actions in ../pull-requests.ts sind
 * dünne Hüllen. Der Auslöser (`actor`) kommt von außen: Nutzername der Oberfläche oder
 * `agent:<name>` über MCP.
 *
 * Audit: Erfolg `pr.rebase` bzw. `pr.close`, nicht ausgeführte Versuche `….skipped` (Zustand passt
 * nicht, nichts geändert) und `….failed` (Plattform- oder Konfigurationsfehler), wie beim Merge.
 */
export type PullRequestPlatform = Pick<
  PlatformAdapter,
  "getPullRequestState" | "requestChangeRequestRefresh" | "closeChangeRequest"
>;

export type PullRequestDeps = {
  db: Db;
  platform: PullRequestPlatform;
  /** CE-Client zum Einreihen des Laufs nach dem Setzen des Häkchens. */
  ce: JobDeps["ce"];
  now?: () => Date;
};

export type PullRequestActionInput = { pullRequestId: string; actor: string };

const idSchema = z.uuid();

type Row = {
  prId: string;
  number: number;
  url: string;
  state: "open" | "merged" | "closed";
  repoId: string;
  fullName: string;
  defaultBranch: string;
  archived: boolean;
  removedAt: Date | null;
  installationId: number | null;
  ownerName: string;
};

async function loadRow(db: Db, id: string): Promise<Row | null> {
  const [row] = await db
    .select({
      prId: pullRequests.id,
      number: pullRequests.number,
      url: pullRequests.url,
      state: pullRequests.state,
      repoId: repositories.id,
      fullName: repositories.fullName,
      defaultBranch: repositories.defaultBranch,
      archived: repositories.archived,
      removedAt: repositories.removedAt,
      installationId: platformConnections.installationId,
      ownerName: platformConnections.ownerName,
    })
    .from(pullRequests)
    .innerJoin(repositories, eq(pullRequests.repositoryId, repositories.id))
    .innerJoin(platformConnections, eq(repositories.connectionId, platformConnections.id))
    .where(eq(pullRequests.id, id));
  return row ?? null;
}

/** Verständliche Meldung ohne Token, Header oder Rohantwort der Plattform. */
function failureMessage(e: unknown): string {
  if (e instanceof PlatformPermissionError || e instanceof PlatformRejectedError) return e.userMessage;
  if (e instanceof RateLimitPause) {
    return e.resetAt
      ? `Kontingent knapp, wieder möglich ab ${formatTime(e.resetAt)}.`
      : "Das Kontingent der Plattform ist knapp. Bitte später erneut versuchen.";
  }
  if (e instanceof PlatformApiError) {
    return e.status === 0
      ? "Die Plattform war nicht erreichbar. Bitte später erneut versuchen."
      : `Die Plattform hat die Anfrage abgelehnt (Status ${e.status}).`;
  }
  return "Unerwarteter Fehler bei der PR-Aktion.";
}

/** Audit-Eintrag; scheitert er, bleibt das Ergebnis gültig (die Plattform wurde schon bedient). */
async function auditQuietly(db: Db, entry: { actor: string; action: string; target: string }): Promise<void> {
  try {
    await writeAudit(db, entry);
  } catch {
    console.error(`Audit-Eintrag ${entry.action} konnte nicht geschrieben werden.`);
  }
}

type Kind = "rebase" | "close";
const ACTION: Record<Kind, string> = { rebase: "pr.rebase", close: "pr.close" };

const target = (row: Row) => `${row.fullName} #${row.number}`;
const link = (row: Row) => ({ href: row.url, label: `PR #${row.number} auf GitHub ansehen`, external: true });

async function reject(
  db: Db,
  kind: Kind,
  actor: string,
  suffix: "skipped" | "failed",
  targetText: string,
  message: string,
): Promise<ActionState> {
  await auditQuietly(db, { actor, action: `${ACTION[kind]}.${suffix}`, target: targetText });
  return suffix === "failed" ? failed(message) : done("warnung", message);
}

/**
 * Gemeinsame Vorprüfung: PR bekannt, Repo erreichbar, laut Datenbank offen, und live noch offen.
 * Liefert die Zeile, oder das fertige Ergebnis der Ablehnung (mit Audit).
 */
async function precheck(
  deps: PullRequestDeps,
  kind: Kind,
  input: PullRequestActionInput,
): Promise<{ row: Row; conn: { externalConnectionId: string; ownerName: string }; ref: { fullName: string; defaultBranch: string } } | ActionState> {
  const { db, platform } = deps;
  const { actor } = input;
  const parsed = idSchema.safeParse(input.pullRequestId);
  const row = parsed.success ? await loadRow(db, parsed.data) : null;
  if (!row) return reject(db, kind, actor, "failed", "unbekannter PR", "Unbekannter Pull Request.");
  const t = target(row);
  if (row.removedAt) return reject(db, kind, actor, "failed", t, "Das Repo ist auf der Plattform nicht mehr vorhanden.");
  if (row.archived) return reject(db, kind, actor, "failed", t, "Das Repo ist archiviert; dort lässt sich nichts ändern.");
  if (row.installationId === null) {
    return reject(db, kind, actor, "failed", t, "Für diesen Owner ist keine Installation der App hinterlegt.");
  }
  if (row.state !== "open") return reject(db, kind, actor, "skipped", t, "Der PR ist nicht mehr offen.");

  const conn = { externalConnectionId: String(row.installationId), ownerName: row.ownerName };
  const ref = { fullName: row.fullName, defaultBranch: row.defaultBranch };

  // Live prüfen: zwischen Anzeige und Bestätigung kann der PR gemergt oder geschlossen worden sein.
  let live;
  try {
    live = await platform.getPullRequestState(conn, ref, row.number);
  } catch (e) {
    return reject(db, kind, actor, "failed", t, failureMessage(e));
  }
  if (live.state !== "open") {
    const clock = deps.now ?? (() => new Date());
    try {
      await db
        .update(pullRequests)
        .set(live.state === "merged" ? { state: "merged", mergedAt: live.mergedAt ? new Date(live.mergedAt) : clock() } : { state: "closed" })
        .where(eq(pullRequests.id, row.prId));
    } catch {
      console.error("PR-Aktion: Stand konnte nicht gespeichert werden.");
    }
    return reject(
      db,
      kind,
      actor,
      "skipped",
      t,
      live.state === "merged" ? "Der PR ist inzwischen gemergt." : "Der PR ist inzwischen geschlossen.",
    );
  }
  return { row, conn, ref };
}

const isState = (v: unknown): v is ActionState => typeof v === "object" && v !== null && "status" in v;

/**
 * Renovate den PR neu aufbauen lassen: setzt das Rebase-Häkchen im PR-Text und reiht danach einen
 * Lauf für das Repo ein, damit der Neuaufbau nicht vom Webhook für das Bearbeiten abhängt.
 * Hinweis: Commits, die jemand auf den Renovate-Branch gepusht hat, gehen beim Neuaufbau verloren.
 */
export async function rebasePullRequestCore(
  deps: PullRequestDeps,
  input: PullRequestActionInput,
): Promise<ActionState> {
  const pre = await precheck(deps, "rebase", input);
  if (isState(pre)) return pre;
  const { row, conn, ref } = pre;
  const { actor } = input;

  let result;
  try {
    result = await deps.platform.requestChangeRequestRefresh(conn, ref, row.number);
  } catch (e) {
    return reject(deps.db, "rebase", actor, "failed", target(row), failureMessage(e));
  }
  if (result === "already") {
    await auditQuietly(deps.db, { actor, action: `${ACTION.rebase}.skipped`, target: target(row) });
    return done("neutral", "Der Neuaufbau ist schon angefordert (Häkchen gesetzt). Der PR bleibt unverändert.", link(row));
  }
  if (result === "unavailable") {
    return reject(
      deps.db,
      "rebase",
      actor,
      "skipped",
      target(row),
      "Im PR-Text fehlt das Rebase-Häkchen von Renovate. Der PR bleibt unverändert; ein Neuaufbau ist hier nicht möglich.",
    );
  }

  await auditQuietly(deps.db, { actor, action: ACTION.rebase, target: target(row) });

  // Lauf einreihen; scheitert das, ist das Häkchen trotzdem gesetzt (Renovate sieht es beim nächsten Lauf).
  let runNote: string;
  try {
    const run = await triggerRepoRunCore({ db: deps.db, ce: deps.ce, actor }, row.repoId);
    runNote = run.status === "done" ? run.message : "Der Lauf konnte nicht eingereiht werden.";
  } catch (e) {
    runNote = e instanceof ActionError ? e.message : "Der Lauf konnte nicht eingereiht werden.";
    return done("warnung", `Neuaufbau angefordert (Häkchen gesetzt). ${runNote} Renovate baut den PR beim nächsten Lauf neu auf.`, link(row));
  }
  return done("erfolg", `Neuaufbau für ${target(row)} angefordert (Häkchen gesetzt). ${runNote}`, link(row));
}

/** Einen offenen Update-PR schließen, ohne zu mergen; danach führt das Dashboard ihn als geschlossen. */
export async function closePullRequestCore(
  deps: PullRequestDeps,
  input: PullRequestActionInput,
): Promise<ActionState> {
  const pre = await precheck(deps, "close", input);
  if (isState(pre)) return pre;
  const { row, conn, ref } = pre;
  const { actor } = input;

  try {
    await deps.platform.closeChangeRequest(conn, ref, row.number);
  } catch (e) {
    return reject(deps.db, "close", actor, "failed", target(row), failureMessage(e));
  }

  // Geschlossen: ein Fehler beim Speichern darf das nicht als "fehlgeschlagen" melden. Der nächste
  // Abgleich zieht den Stand ohnehin nach.
  try {
    await deps.db.transaction(async (tx) => {
      await tx.update(pullRequests).set({ state: "closed" }).where(eq(pullRequests.id, row.prId));
      await writeAudit(tx, { actor, action: ACTION.close, target: target(row) });
    });
  } catch {
    console.error("PR schließen: Ergebnis konnte nicht gespeichert werden (der PR ist geschlossen).");
    await auditQuietly(deps.db, { actor, action: ACTION.close, target: target(row) });
  }
  return done(
    "erfolg",
    `${target(row)} ist geschlossen. Renovate schlägt diese Version nicht erneut vor.`,
    link(row),
  );
}
