import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const OUTPOST = "http://outpost.test:9000";

/** Frisches Modul je Test: proxy.ts hält den Checker im Modulzustand. */
async function loadProxy() {
  vi.resetModules();
  return (await import("./proxy")).proxy;
}

function req(path: string, init: { method?: string; headers?: Record<string, string> } = {}) {
  return new NextRequest(`http://dashboard.test${path}`, {
    method: init.method ?? "GET",
    headers: { host: "dashboard.test", ...init.headers },
  });
}

/** Header, die Next der nachgelagerten Anwendung übergibt (x-middleware-request-*). */
function forwarded(res: Response): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of res.headers) {
    if (k.startsWith("x-middleware-request-")) out[k.slice("x-middleware-request-".length)] = v;
  }
  return out;
}

describe("proxy()", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.stubEnv("AUTHENTIK_OUTPOST_INTERNAL_URL", OUTPOST);
    fetchMock = vi.fn(
      async () =>
        new Response(null, { status: 200, headers: { "X-authentik-username": "echter-nutzer", "X-authentik-name": "Echt" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("entfernt eingehende X-authentik-*, Remote-* und x-dashboard-user und setzt den Nutzer nur aus der Outpost-Antwort", async () => {
    const proxy = await loadProxy();
    const res = await proxy(
      req("/repos", {
        headers: {
          cookie: "authentik_proxy_abc=abc",
          "remote-user": "angreifer",
          "remote-groups": "admins",
          "remote-name": "Angreifer",
          "remote-email": "a@evil.test",
          "x-authentik-username": "angreifer",
          "x-authentik-groups": "admin",
          "x-authentik-meta-app": "evil",
          "x-dashboard-user": "angreifer",
        },
      }),
    );
    expect(res.status).toBe(200);
    const h = forwarded(res);
    expect(h["x-dashboard-user"]).toBe("echter-nutzer");
    expect(h["remote-user"]).toBeUndefined();
    expect(h["remote-groups"]).toBeUndefined();
    expect(h["remote-name"]).toBeUndefined();
    expect(h["remote-email"]).toBeUndefined();
    expect(h["x-authentik-username"]).toBeUndefined();
    expect(h["x-authentik-groups"]).toBeUndefined();
    expect(h["x-authentik-meta-app"]).toBeUndefined();
    // Der Outpost wurde mit dem Cookie gefragt, nicht mit den gefälschten Headern.
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${OUTPOST}/outpost.goauthentik.io/auth/nginx`);
    expect((init as RequestInit).headers).toMatchObject({ Cookie: "authentik_proxy_abc=abc" });
    expect(JSON.stringify((init as RequestInit).headers)).not.toMatch(/angreifer/i);
  });

  it("setzt x-dashboard-user nicht, wenn der Outpost keinen Nutzer liefert, und weist ab", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 401 }));
    const proxy = await loadProxy();
    const res = await proxy(req("/", { headers: { cookie: "x=1", "x-dashboard-user": "angreifer" } }));
    expect(res.status).toBe(403);
    expect(forwarded(res)["x-dashboard-user"]).toBeUndefined();
  });

  it("antwortet ohne Cookie mit 403, ohne den Outpost zu fragen", async () => {
    const proxy = await loadProxy();
    const res = await proxy(req("/"));
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("antwortet bei fehlender AUTHENTIK_OUTPOST_INTERNAL_URL mit 403, auch mit Cookie", async () => {
    vi.stubEnv("AUTHENTIK_OUTPOST_INTERNAL_URL", "");
    const proxy = await loadProxy();
    const res = await proxy(req("/", { headers: { cookie: "x=1" } }));
    expect(res.status).toBe(403);
    expect(await res.text()).toBe("Zugriff verweigert");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("antwortet mit 403, wenn der Outpost nicht erreichbar ist (fail-closed), auch mit Cookie", async () => {
    fetchMock.mockRejectedValue(new Error("ECONNREFUSED"));
    const proxy = await loadProxy();
    const res = await proxy(req("/", { headers: { cookie: "x=1" } }));
    expect(res.status).toBe(403);
    expect(await res.text()).toBe("Zugriff verweigert");
  });

  it("antwortet bei Zeitüberschreitung des Outposts mit 403", async () => {
    fetchMock.mockRejectedValue(new DOMException("timeout", "TimeoutError"));
    const proxy = await loadProxy();
    const res = await proxy(req("/", { headers: { cookie: "x=1" } }));
    expect(res.status).toBe(403);
  });

  it("lässt GET /api/health ohne Prüfung durch", async () => {
    const proxy = await loadProxy();
    const res = await proxy(req("/api/health"));
    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(forwarded(res)["x-dashboard-user"]).toBeUndefined();
  });

  it("lässt /mcp ohne Sitzung durch, ohne den Outpost zu fragen, und entfernt gefälschte Identitäts-Header", async () => {
    const proxy = await loadProxy();
    const res = await proxy(
      req("/mcp", {
        method: "POST",
        headers: {
          authorization: "Bearer test-platzhalter",
          "x-dashboard-user": "angreifer",
          "x-authentik-username": "angreifer",
          "X-authentik-groups": "admin",
          "remote-user": "angreifer",
        },
      }),
    );
    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    const h = forwarded(res);
    expect(h["x-dashboard-user"]).toBeUndefined();
    expect(h["x-authentik-username"]).toBeUndefined();
    expect(h["x-authentik-groups"]).toBeUndefined();
    expect(h["remote-user"]).toBeUndefined();
    expect(h["authorization"]).toBe("Bearer test-platzhalter");
  });

  it("lässt /mcp auch bei nicht erreichbarem Outpost und fehlender Outpost-URL durch", async () => {
    vi.stubEnv("AUTHENTIK_OUTPOST_INTERNAL_URL", "");
    const proxy = await loadProxy();
    const res = await proxy(req("/mcp", { method: "POST" }));
    expect(res.status).toBe(200);
  });

  it.each(["/mcpx", "/mcp/", "/mcp/foo", "/pull-requests", "/MCP"])("sperrt %s ohne Sitzung weiterhin", async (path) => {
    const proxy = await loadProxy();
    const res = await proxy(req(path, { method: "POST", headers: { authorization: "Bearer test-platzhalter" } }));
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-protected-resource/mcp",
    "/.well-known/oauth-authorization-server",
    "/.well-known/oauth-authorization-server/mcp",
  ])("antwortet auf %s mit 404, ohne den Outpost zu fragen", async (path) => {
    const proxy = await loadProxy();
    const res = await proxy(req(path));
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sperrt andere Pfade unter /.well-known/ weiterhin", async () => {
    const proxy = await loadProxy();
    const res = await proxy(req("/.well-known/security.txt"));
    expect(res.status).toBe(403);
  });

  it("prüft POST /api/health dagegen wie jede andere Anfrage", async () => {
    const proxy = await loadProxy();
    const res = await proxy(req("/api/health", { method: "POST" }));
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
