import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { handleMcpRequest, type McpHandlerDeps } from "./handler";
import { generateToken, verifyToken, type AgentPrincipal, type AgentTier } from "./tokens";
import { createTestDb } from "./test-support";

/**
 * Route /mcp (Task 2.2): Token-Prüfung zuerst, einheitliche 401, zustandsloser Transport. Der erste
 * Block läuft mit Ersatz-Prüfung ohne Datenbank, der zweite mit echten Tokens gegen Postgres
 * (DATABASE_URL, ohne die Variable übersprungen).
 */
const adminUrl = process.env.DATABASE_URL;
const URL_MCP = "https://dashboard.test/mcp";

const rpc = (id: number, method: string, params: Record<string, unknown> = {}) =>
  JSON.stringify({ jsonrpc: "2.0", id, method, params });
const INIT = rpc(1, "initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "test", version: "1" },
});

function post(body: string, headers: Record<string, string> = {}): Request {
  return new Request(URL_MCP, {
    method: "POST",
    body,
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
  });
}

const principal = (tier: AgentTier): AgentPrincipal => ({
  tokenId: "t",
  tenantId: "x",
  name: "bot",
  tier,
  actor: "agent:bot",
});

function fakeDeps(over: Partial<McpHandlerDeps> = {}): McpHandlerDeps {
  return {
    getDb: () => ({}) as Db,
    verify: async () => principal(0),
    toolDeps: (db) => ({ db }) as never,
    ...over,
  };
}

async function expectUnauthorized(res: Response) {
  expect(res.status).toBe(401);
  expect(res.headers.get("www-authenticate")).toBe("Bearer");
  expect(await res.json()).toEqual({ error: "unauthorized" });
}

describe("handleMcpRequest ohne Datenbank", () => {
  it("ohne Token: 401 mit WWW-Authenticate, die Prüfung bekommt den Header", async () => {
    const verify = vi.fn(async () => null);
    await expectUnauthorized(await handleMcpRequest(post(INIT), fakeDeps({ verify })));
    expect(verify).toHaveBeenCalledWith(expect.anything(), null);
  });

  it("Datenbank oder Prüfung werfen: 401 wie bei jedem anderen Grund, nichts wird ausgeführt", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const run = vi.fn();
    const deps = (over: Partial<McpHandlerDeps>) => fakeDeps({ toolDeps: run as never, ...over });
    await expectUnauthorized(
      await handleMcpRequest(post(INIT), deps({ getDb: () => { throw new Error("DATABASE_URL fehlt: postgres://u:pw@h/db"); } })),
    );
    await expectUnauthorized(
      await handleMcpRequest(post(INIT), deps({ verify: async () => { throw new Error("pool down"); } })),
    );
    expect(run).not.toHaveBeenCalled();
    expect(log.mock.calls.flat().join(" ")).not.toContain("postgres://");
    log.mockRestore();
  });

  it("GET und DELETE: 405 mit Allow POST, aber nur nach gültigem Token", async () => {
    for (const method of ["GET", "DELETE"]) {
      const ok = await handleMcpRequest(new Request(URL_MCP, { method }), fakeDeps());
      expect(ok.status).toBe(405);
      expect(ok.headers.get("allow")).toBe("POST");
      await expectUnauthorized(
        await handleMcpRequest(new Request(URL_MCP, { method }), fakeDeps({ verify: async () => null })),
      );
    }
  });

  it("Batch-Anfragen: 400, kein Werkzeug läuft (Rate-Limit zählt sonst nur eine Anfrage)", async () => {
    const run = vi.fn();
    const batch = "[" + [1, 2, 3].map((i) => rpc(i, "tools/list")).join(",") + "]";
    const res = await handleMcpRequest(post(batch), fakeDeps({ toolDeps: run as never }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toMatch(/Batch/);
    expect(run).not.toHaveBeenCalled();
  });

  it("zu großer Körper und ungültiges JSON: 400", async () => {
    const big = await handleMcpRequest(post(rpc(1, "tools/list", { pad: "x".repeat(70 * 1024) })), fakeDeps());
    expect(big.status).toBe(400);
    const bad = await handleMcpRequest(post("{nope"), fakeDeps());
    expect(bad.status).toBe(400);
  });

  it("ohne Token wird der Körper gar nicht erst gelesen: 401 auch bei Batch", async () => {
    const batch = "[" + rpc(1, "tools/list") + "]";
    await expectUnauthorized(await handleMcpRequest(post(batch), fakeDeps({ verify: async () => null })));
  });

  it("initialize mit gültigem Token: JSON-Antwort ohne Sitzungs-ID", async () => {
    const res = await handleMcpRequest(post(INIT, { authorization: "Bearer x" }), fakeDeps());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("mcp-session-id")).toBeNull();
    const body = await res.json();
    expect(body.result.serverInfo.name).toBe("renovate-dashboard");
    expect(body.result.capabilities).toHaveProperty("tools");
  });

  it("tools/list ist nach der Stufe des Tokens gefiltert, ohne vorheriges initialize", async () => {
    const list = async (tier: AgentTier) => {
      const res = await handleMcpRequest(post(rpc(2, "tools/list")), fakeDeps({ verify: async () => principal(tier) }));
      expect(res.status).toBe(200);
      return ((await res.json()).result.tools as { name: string }[]).map((t) => t.name);
    };
    const t1 = await list(1);
    expect(t1).toContain("trigger_run");
    expect(t1).not.toContain("merge_pull_request");
    expect(await list(0)).toHaveLength(6);
    expect(await list(3)).toHaveLength(15);
  });

  it("tools/call über der Stufe: Werkzeugfehler mit nötiger Stufe, kein HTTP-Fehler", async () => {
    const res = await handleMcpRequest(
      post(rpc(3, "tools/call", { name: "close_pull_request", arguments: { repo: "o/a", number: 1 } })),
      fakeDeps({ verify: async () => principal(2) }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain("Stufe 3");
  });

  it("ohne passenden Accept-Header lehnt der Transport ab (406)", async () => {
    const res = await handleMcpRequest(
      new Request(URL_MCP, { method: "POST", body: INIT, headers: { "content-type": "application/json" } }),
      fakeDeps(),
    );
    expect(res.status).toBe(406);
  });
});

describe.skipIf(!adminUrl)("handleMcpRequest mit echten Tokens (Postgres)", () => {
  let db: Db;
  let drop: () => Promise<void>;
  let tenantId: string;
  const deps = (): McpHandlerDeps => ({ ...fakeDeps({ getDb: () => db, verify: verifyToken }), toolDeps: (d) => ({ db: d }) as never });

  beforeAll(async () => {
    const t = await createTestDb("dashboard_mcp_route");
    db = t.db;
    drop = t.drop;
  });
  afterAll(async () => {
    await drop?.();
  });
  beforeEach(async () => {
    await db.delete(schema.agentTokens);
    await db.delete(schema.tenants);
    const [t] = await db.insert(schema.tenants).values({ name: "T" }).returning();
    tenantId = t!.id;
  });

  async function addToken(over: Partial<typeof schema.agentTokens.$inferInsert> = {}) {
    const g = generateToken();
    await db.insert(schema.agentTokens).values({
      tenantId,
      name: `bot-${Math.random().toString(36).slice(2, 8)}`,
      tier: 0,
      tokenHash: g.tokenHash,
      tokenPrefix: g.tokenPrefix,
      createdBy: "sascha",
      ...over,
    });
    return g.token;
  }

  it("gültiges Token (mit und ohne Bearer): initialize klappt", async () => {
    const token = await addToken();
    for (const header of [`Bearer ${token}`, token]) {
      const res = await handleMcpRequest(post(INIT, { authorization: header }), deps());
      expect(res.status).toBe(200);
      expect((await res.json()).result.serverInfo.name).toBe("renovate-dashboard");
    }
  });

  it("unbekanntes, widerrufenes und abgelaufenes Token: dieselbe 401", async () => {
    const revoked = await addToken({ revokedAt: new Date(), revokedBy: "sascha" });
    const expired = await addToken({ expiresAt: new Date(Date.now() - 60_000) });
    const unknown = generateToken().token;
    const bodies: string[] = [];
    for (const t of [revoked, expired, unknown, "Bearer falsch"]) {
      const res = await handleMcpRequest(post(INIT, { authorization: t }), deps());
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toBe("Bearer");
      bodies.push(await res.text());
    }
    expect(new Set(bodies).size).toBe(1);
  });

  it("Sitzungs-Cookie ohne Token: 401", async () => {
    await addToken();
    const res = await handleMcpRequest(
      post(INIT, { cookie: "authentik_proxy_abc=sitzung", "x-dashboard-user": "sascha" }),
      deps(),
    );
    expect(res.status).toBe(401);
  });

  it("die Stufe des Tokens bestimmt die Liste; die Nutzung wird festgehalten", async () => {
    const token = await addToken({ tier: 1, name: "verwalter" });
    const res = await handleMcpRequest(post(rpc(2, "tools/list"), { authorization: token }), deps());
    const names = ((await res.json()).result.tools as { name: string }[]).map((t) => t.name);
    expect(names).toContain("rebase_pull_request");
    expect(names).not.toContain("merge_pull_request");
    const [row] = await db.select().from(schema.agentTokens);
    expect(row!.lastUsedAt).not.toBeNull();
  });
});
