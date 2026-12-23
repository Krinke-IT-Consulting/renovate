import type { z } from "zod";
import type { MergePlatform } from "@/actions/core/merge";
import type { PullRequestPlatform } from "@/actions/core/pull-requests";
import type { CeClient } from "@/ce";
import type { Db } from "@/db/client";
import type { RolloutService } from "@/rollout/types";
import type { AgentPrincipal, AgentTier } from "./tokens";

/**
 * Typen der Werkzeug-Registry (Change agent-mcp-zugang, design.md Entscheidung 5). Die Kennzeichnung
 * `kind` wird zu MCP-Annotationen: lesend = readOnlyHint, ändernd = nicht schreibgeschützt und nicht
 * zerstörerisch, einschneidend = destructiveHint.
 */
export type ToolKind = "read" | "change" | "destructive";

/**
 * Abhängigkeiten der Werkzeuge. Plattform, CE-Client und Rollout werden erst beim Aufruf gebaut,
 * damit lesende Werkzeuge ohne deren Konfiguration laufen; die Fabriken werfen ActionError mit einer
 * Meldung ohne Werte, wenn die Konfiguration fehlt.
 */
export type ToolDeps = {
  db: Db;
  mergePlatform: () => MergePlatform;
  pullRequestPlatform: () => PullRequestPlatform;
  ce: () => CeClient;
  rollout: () => RolloutService;
};

export type ToolContext = { principal: AgentPrincipal; deps: ToolDeps };

/** Ergebnis eines Werkzeugs: deutscher Text plus strukturierter Inhalt; `isError` für Fehler. */
export type ToolOutput = { text: string; data?: Record<string, unknown>; isError?: boolean };

export type ToolDefinition = {
  name: string;
  title: string;
  /** Nennt die Wirkung (Spec "Kennzeichnung der Werkzeuge"). */
  description: string;
  tier: AgentTier;
  kind: ToolKind;
  input: z.ZodType<Record<string, unknown>>;
  run: (ctx: ToolContext, args: never) => Promise<ToolOutput>;
};

/** Typisiert `run` über das Eingabeschema und löscht den Typ danach für die Registry. */
export function defineTool<S extends z.ZodType<Record<string, unknown>>>(def: {
  name: string;
  title: string;
  description: string;
  tier: AgentTier;
  kind: ToolKind;
  input: S;
  run: (ctx: ToolContext, args: z.output<S>) => Promise<ToolOutput>;
}): ToolDefinition {
  return def as unknown as ToolDefinition;
}
