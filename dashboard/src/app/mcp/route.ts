import { handleMcpRequest } from "@/mcp/handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * MCP-Endpunkt für Agenten (Change agent-mcp-zugang). Der Proxy lässt `/mcp` ohne Sitzung durch; die
 * Token-Prüfung in `handleMcpRequest` ist die einzige Schranke. GET und DELETE antworten 405
 * (zustandslos, keine Sitzung).
 */
export async function POST(request: Request) {
  return handleMcpRequest(request);
}

export async function GET(request: Request) {
  return handleMcpRequest(request);
}

export async function DELETE(request: Request) {
  return handleMcpRequest(request);
}
