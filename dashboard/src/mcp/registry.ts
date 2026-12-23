import { z } from "zod";
import { ActionError, FALLBACK_ERROR } from "@/actions/result";
import type { AgentTier } from "./tokens";
import { readTools } from "./tools-read";
import { writeTools } from "./tools-write";
import type { ToolContext, ToolDefinition, ToolOutput } from "./types";

/**
 * Registry der MCP-Werkzeuge (design.md Entscheidung 5). Eine Liste, aus der `tools/list` (nach
 * Stufe gefiltert), `tools/call` (Stufenprüfung, Fehlerabbildung) und die Doku-Prüfung speisen. Es
 * gibt kein Werkzeug für Tokens, Stufen oder Einstellungen (Spec "Nur der Betreiber verwaltet Tokens").
 */
export const TOOLS: readonly ToolDefinition[] = [...readTools, ...writeTools];

export type ListedTool = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: {
    title: string;
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint?: boolean;
    openWorldHint: boolean;
  };
};

function inputSchema(tool: ToolDefinition): Record<string, unknown> {
  const schema = z.toJSONSchema(tool.input, { io: "input" }) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}

export function annotationsFor(tool: ToolDefinition): ListedTool["annotations"] {
  switch (tool.kind) {
    case "read":
      return { title: tool.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
    case "change":
      return { title: tool.title, readOnlyHint: false, destructiveHint: false, openWorldHint: false };
    case "destructive":
      return { title: tool.title, readOnlyHint: false, destructiveHint: true, openWorldHint: false };
  }
}

/** Werkzeuge bis zur Stufe des Tokens (jede Stufe schließt die niedrigeren ein). */
export function listTools(tier: AgentTier): ListedTool[] {
  return TOOLS.filter((t) => t.tier <= tier).map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: inputSchema(t),
    annotations: annotationsFor(t),
  }));
}

const error = (text: string): ToolOutput => ({ text, isError: true });

/** Fehlertext einer ungültigen Eingabe: nur Feldnamen und Regeln, nie die übergebenen Werte. */
function inputError(e: z.ZodError): string {
  const parts = e.issues.map((i) => `${i.path.join(".") || "Eingabe"}: ${i.message}`);
  return `Ungültige Eingabe (${parts.join("; ")}).`;
}

/**
 * Führt ein Werkzeug aus. Stufe vor Eingabe: ein zu hohes Werkzeug wird nie ausgeführt und nennt die
 * nötige Stufe. Fehler werden zu Werkzeugergebnissen mit `isError`; unerwartete ergeben die feste
 * Rückfallmeldung, im Log nur Werkzeugname, Auslöser und Fehlername.
 */
export async function callTool(ctx: ToolContext, name: string, rawArgs: unknown): Promise<ToolOutput> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return error("Unbekanntes Werkzeug.");
  if (tool.tier > ctx.principal.tier) {
    return error(
      `Das Werkzeug ${tool.name} braucht mindestens Stufe ${tool.tier}; dieses Token hat Stufe ${ctx.principal.tier}. Es wurde nichts ausgeführt.`,
    );
  }
  const parsed = tool.input.safeParse(rawArgs ?? {});
  if (!parsed.success) return error(inputError(parsed.error));
  try {
    return await tool.run(ctx, parsed.data as never);
  } catch (e) {
    if (e instanceof ActionError) return error(e.message);
    console.error(`MCP-Werkzeug ${tool.name} (${ctx.principal.actor}) fehlgeschlagen: ${e instanceof Error ? e.name : "unbekannt"}`);
    return error(FALLBACK_ERROR);
  }
}
