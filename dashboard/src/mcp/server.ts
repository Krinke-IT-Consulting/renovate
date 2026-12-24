import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { callTool, listTools } from "./registry";
import type { ToolContext } from "./types";

/**
 * MCP-Server für genau eine Anfrage und ein geprüftes Token (design.md Entscheidung 2): `tools/list`
 * und `tools/call` sind eigene Handler, damit die Liste nach Stufe gefiltert wird.
 */
export function createMcpServer(ctx: ToolContext): Server {
  const server = new Server(
    { name: "renovate-dashboard", version: "1.0.0" },
    {
      capabilities: { tools: {} },
      instructions:
        "Renovate-Plattform: lesende Werkzeuge zeigen Repos, offene Update-PRs, Probleme und Läufe; höhere Stufen stoßen Läufe an, mergen und greifen ein. Aufrufe über der Stufe des Tokens werden abgelehnt.",
    },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: listTools(ctx.principal.tier) }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const out = await callTool(ctx, request.params.name, request.params.arguments);
    return {
      content: [{ type: "text" as const, text: out.text }],
      ...(out.data ? { structuredContent: out.data } : {}),
      ...(out.isError ? { isError: true } : {}),
    };
  });
  return server;
}
