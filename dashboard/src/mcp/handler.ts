import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { getCeClientFromEnv } from "@/actions/deps";
import { getDb, type Db } from "@/db/client";
import { getMergePlatform } from "@/merge/runtime";
import { getPullRequestPlatform } from "@/platform/pull-requests-runtime";
import { getRolloutServiceForActions } from "@/rollout/registry";
import { createMcpServer } from "./server";
import { verifyToken, type AgentPrincipal } from "./tokens";
import type { ToolDeps } from "./types";

/**
 * Anfragebehandlung von `/mcp` (Spec agent-access, "Token-Prüfung am Endpunkt"). Die Token-Prüfung
 * kommt vor jeder weiteren Arbeit und ist die einzige Schranke: Der Proxy lässt den Pfad ohne
 * Sitzung durch. Jeder Grund für eine Ablehnung, auch ein Datenbankfehler, ergibt dieselbe 401.
 */
export type McpHandlerDeps = {
  getDb: () => Db;
  verify: (db: Db, header: string | null) => Promise<AgentPrincipal | null>;
  toolDeps: (db: Db) => ToolDeps;
};

export const defaultHandlerDeps: McpHandlerDeps = {
  getDb,
  verify: verifyToken,
  toolDeps: (db) => ({
    db,
    mergePlatform: getMergePlatform,
    pullRequestPlatform: getPullRequestPlatform,
    ce: getCeClientFromEnv,
    rollout: getRolloutServiceForActions,
  }),
};

const NO_STORE = { "cache-control": "no-store" };

export function unauthorized(): Response {
  return new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
    headers: { "content-type": "application/json", "www-authenticate": "Bearer", ...NO_STORE },
  });
}

function methodNotAllowed(): Response {
  return new Response(JSON.stringify({ error: "method_not_allowed" }), {
    status: 405,
    headers: { "content-type": "application/json", allow: "POST", ...NO_STORE },
  });
}

/** Obergrenze für den Anfragekörper; Werkzeugaufrufe sind klein. */
export const MAX_BODY_BYTES = 64 * 1024;

function badRequest(code: number, message: string): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code, message } }), {
    status: 400,
    headers: { "content-type": "application/json", ...NO_STORE },
  });
}

/**
 * Liest den Körper selbst, damit JSON-RPC-Batches abgelehnt werden: Ein Batch wäre für das
 * Rate-Limit nur eine Anfrage, der Transport führte aber bis zu 100 Aufrufe gleichzeitig aus
 * (Sicherheitsreview). Batches sind seit MCP 2025-06-18 nicht mehr Teil des Protokolls.
 */
async function readSingleMessage(request: Request): Promise<{ body: unknown } | { error: Response }> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return { error: badRequest(-32600, "Anfrage zu groß.") };
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { error: badRequest(-32700, "Anfrage nicht lesbar.") };
  }
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) {
    return { error: badRequest(-32600, "Anfrage zu groß.") };
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { error: badRequest(-32700, "Ungültiges JSON.") };
  }
  if (Array.isArray(body)) {
    return { error: badRequest(-32600, "Batch-Anfragen werden nicht unterstützt; bitte eine Nachricht je Anfrage.") };
  }
  return { body };
}

function serverError(): Response {
  return new Response(JSON.stringify({ error: "internal_error" }), {
    status: 500,
    headers: { "content-type": "application/json", ...NO_STORE },
  });
}

export async function handleMcpRequest(
  request: Request,
  deps: McpHandlerDeps = defaultHandlerDeps,
): Promise<Response> {
  let db: Db;
  let principal: AgentPrincipal | null;
  try {
    db = deps.getDb();
    principal = await deps.verify(db, request.headers.get("authorization"));
  } catch (e) {
    console.error(`MCP-Anmeldung fehlgeschlagen (${e instanceof Error ? e.name : "Fehler"}).`);
    return unauthorized();
  }
  if (!principal) return unauthorized();

  // Zustandslos, nur POST (design.md Entscheidung 2): kein Stream, keine Sitzung zum Beenden.
  if (request.method !== "POST") return methodNotAllowed();

  const message = await readSingleMessage(request);
  if ("error" in message) return message.error;

  const server = createMcpServer({ principal, deps: deps.toolDeps(db) });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  try {
    await server.connect(transport);
    return await transport.handleRequest(request, { parsedBody: message.body });
  } catch (e) {
    console.error(`MCP-Anfrage fehlgeschlagen (${e instanceof Error ? e.name : "Fehler"}).`);
    return serverError();
  } finally {
    await server.close().catch(() => undefined);
  }
}
