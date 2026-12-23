import { describe, expect, it, vi } from "vitest";
import { createSessionChecker, isAgentPath, isOAuthDiscoveryPath, isStrippedHeader, type SessionRequest } from "./session-check";

const URL_BASE = "http://renovate-authentik-outpost:9000";
const ENDPOINT = `${URL_BASE}/outpost.goauthentik.io/auth/nginx`;

function req(over: { method?: string; pathname?: string; search?: string; headers?: Record<string, string> } = {}): SessionRequest {
  const { headers: h, ...rest } = over;
  const map = new Headers({ cookie: "authentik_proxy_abc=test", host: "renovate.example", ...h });
  return { method: "GET", pathname: "/", search: "?a=1", ...rest, headers: map };
}

function ok(user = "admin") {
  return new Response(null, {
    status: 200,
    headers: { "X-authentik-username": user, "X-authentik-name": "Test Name", "X-authentik-email": "t@example.test" },
  });
}

function setup(respond: () => Promise<Response> | Response = () => ok()) {
  const fetchMock = vi.fn<typeof fetch>(async () => respond());
  let t = 1_000_000;
  const logError = vi.fn();
  const checker = createSessionChecker({
    outpostUrl: URL_BASE,
    fetch: fetchMock,
    now: () => t,
    logError,
  });
  return { checker, fetchMock, logError, advance: (ms: number) => (t += ms) };
}

describe("createSessionChecker", () => {
  it("erlaubt eine gültige Sitzung und übernimmt den Nutzer aus der Antwort des Outposts", async () => {
    const { checker, fetchMock } = setup();
    const result = await checker.check(req({ headers: { "x-forwarded-for": "203.0.113.7" } }));
    expect(result).toEqual({ allow: true, user: { user: "admin", name: "Test Name", email: "t@example.test" } });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(ENDPOINT);
    expect(init?.redirect).toBe("manual");
    expect(init?.headers).toMatchObject({
      Cookie: "authentik_proxy_abc=test",
      Accept: "application/json",
      "X-Original-URL": "https://renovate.example/?a=1",
      "X-Forwarded-Method": "GET",
      "X-Forwarded-Proto": "https",
      "X-Forwarded-Host": "renovate.example",
      "X-Forwarded-Uri": "/?a=1",
      "X-Forwarded-For": "203.0.113.7",
    });
  });

  it("schickt keinen Authorization-Header mit: Bearer- oder Basic-Anmeldung zählt nicht", async () => {
    const { checker, fetchMock } = setup();
    await checker.check(req({ headers: { authorization: "Bearer geheim" } }));
    const sent = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(Object.keys(sent).map((k) => k.toLowerCase())).not.toContain("authorization");
  });

  it("nutzt x-forwarded-proto und x-forwarded-host der Anfrage", async () => {
    const { checker, fetchMock } = setup();
    await checker.check(req({ headers: { "x-forwarded-proto": "http", "x-forwarded-host": "a.example" } }));
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({
      "X-Original-URL": "http://a.example/?a=1",
      "X-Forwarded-Proto": "http",
      "X-Forwarded-Host": "a.example",
    });
  });

  it.each([401, 403, 302])("weist Status %i ab", async (status) => {
    const { checker } = setup(() => new Response(null, { status, headers: { Location: "https://x" } }));
    expect(await checker.check(req())).toEqual({ allow: false });
  });

  it("weist 200 ohne X-authentik-username ab (z. B. Ausnahmepfad oder Endpunkt des Outposts)", async () => {
    const { checker } = setup(() => new Response(null, { status: 200 }));
    expect(await checker.check(req())).toEqual({ allow: false });
  });

  it("weist 200 mit leerem X-authentik-username ab", async () => {
    const { checker } = setup(() => new Response(null, { status: 200, headers: { "X-authentik-username": "  " } }));
    expect(await checker.check(req())).toEqual({ allow: false });
  });

  it("ignoriert Remote-User in der Antwort: Nur X-authentik-username zählt", async () => {
    const { checker } = setup(() => new Response(null, { status: 200, headers: { "Remote-User": "admin" } }));
    expect(await checker.check(req())).toEqual({ allow: false });
  });

  it("weist 500 des Outposts ab und loggt es (z. B. nicht lesbare X-Original-URL)", async () => {
    const { checker, logError } = setup(() => new Response(null, { status: 500 }));
    expect(await checker.check(req())).toEqual({ allow: false });
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it("weist ab, wenn der Outpost nicht erreichbar ist, und loggt höchstens einmal pro Minute ohne Werte", async () => {
    const { checker, logError, advance } = setup(() => {
      throw new Error("ECONNREFUSED test-cookie-wert");
    });
    expect(await checker.check(req())).toEqual({ allow: false });
    await checker.check(req());
    expect(logError).toHaveBeenCalledTimes(1);
    expect(logError.mock.calls[0][0]).not.toContain("test");
    expect(logError.mock.calls[0][0]).not.toContain("ECONNREFUSED");
    advance(61_000);
    await checker.check(req());
    expect(logError).toHaveBeenCalledTimes(2);
  });

  it("weist bei Zeitüberschreitung ab", async () => {
    const { checker } = setup(() => Promise.reject(new DOMException("timeout", "TimeoutError")));
    expect(await checker.check(req())).toEqual({ allow: false });
  });

  it("bricht den Aufruf nach dem Zeitlimit tatsächlich ab (fail-closed ohne Antwort)", async () => {
    // fetch, das nie antwortet und nur auf das Abbruchsignal reagiert.
    const hanging = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    const checker = createSessionChecker({ outpostUrl: URL_BASE, fetch: hanging, timeoutMs: 20, logError: vi.fn() });
    expect(await checker.check(req())).toEqual({ allow: false });
    expect(hanging).toHaveBeenCalledTimes(1);
  });

  it("ignoriert gefälschte eingehende Header: Nutzer stammt aus der Antwort des Outposts", async () => {
    const { checker, fetchMock } = setup(() => ok("echter-nutzer"));
    const result = await checker.check(
      req({
        headers: {
          "remote-user": "admin",
          "x-dashboard-user": "admin",
          "x-authentik-username": "admin",
          "x-authentik-groups": "admin",
        },
      }),
    );
    expect(result).toMatchObject({ allow: true, user: { user: "echter-nutzer" } });
    const sent = Object.keys(fetchMock.mock.calls[0][1]?.headers as Record<string, string>).map((k) => k.toLowerCase());
    expect(sent).not.toContain("remote-user");
    expect(sent).not.toContain("x-dashboard-user");
    expect(sent).not.toContain("x-authentik-username");
    expect(sent).not.toContain("x-authentik-groups");
  });

  it("verwirft den gefälschten Nutzer, wenn der Outpost 401 meldet", async () => {
    const { checker } = setup(() => new Response(null, { status: 401 }));
    const result = await checker.check(req({ headers: { "x-authentik-username": "admin", "x-dashboard-user": "admin" } }));
    expect(result).toEqual({ allow: false });
  });

  it("erkennt zu entfernende Header", () => {
    for (const name of ["X-authentik-username", "x-authentik-meta-app", "X-Authentik-Jwt", "Remote-User", "remote-groups", "X-Dashboard-User"]) {
      expect(isStrippedHeader(name), name).toBe(true);
    }
    for (const name of ["cookie", "x-forwarded-for", "authorization", "x-authentikfoo", "user-agent"]) {
      expect(isStrippedHeader(name), name).toBe(false);
    }
  });

  it("ruft ohne Cookie den Outpost nicht auf und weist ab", async () => {
    const { checker, fetchMock } = setup();
    const headers = new Headers({ host: "renovate.example" });
    expect(await checker.check({ method: "GET", pathname: "/", headers })).toEqual({ allow: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cached positive Ergebnisse 30 s und fragt danach erneut", async () => {
    const { checker, fetchMock, advance } = setup();
    await checker.check(req());
    advance(29_000);
    await checker.check(req());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    advance(2_000);
    await checker.check(req());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("cached nicht pro Cookie oder Host übergreifend und nicht negative Ergebnisse", async () => {
    const { checker, fetchMock } = setup();
    await checker.check(req());
    await checker.check(req({ headers: { cookie: "anderes=1" } }));
    await checker.check(req({ headers: { host: "b.example" } }));
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const denied = setup(() => new Response(null, { status: 401 }));
    await denied.checker.check(req());
    await denied.checker.check(req());
    expect(denied.fetchMock).toHaveBeenCalledTimes(2);
  });

  it("begrenzt den Cache und wirft die ältesten Einträge zuerst raus", async () => {
    const fetchMock = vi.fn(async () => ok());
    const checker = createSessionChecker({
      outpostUrl: URL_BASE,
      fetch: fetchMock as unknown as typeof fetch,
      maxEntries: 2,
    });
    await checker.check(req({ headers: { cookie: "a=1" } }));
    await checker.check(req({ headers: { cookie: "b=1" } }));
    await checker.check(req({ headers: { cookie: "c=1" } }));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await checker.check(req({ headers: { cookie: "c=1" } })); // noch im Cache
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await checker.check(req({ headers: { cookie: "a=1" } })); // verdrängt
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("nimmt nur GET /api/health aus, ohne Prüfung", async () => {
    const { checker, fetchMock } = setup(() => new Response(null, { status: 401 }));
    const bare = new Headers();
    expect(await checker.check({ method: "GET", pathname: "/api/health", headers: bare })).toEqual({
      allow: true,
      user: null,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await checker.check({ method: "POST", pathname: "/api/health", headers: bare })).allow).toBe(false);
    expect((await checker.check({ method: "GET", pathname: "/api/health/x", headers: bare })).allow).toBe(false);
  });

  it("lässt exakt /mcp ohne Sitzung und ohne Outpost-Anfrage durch, ohne Nutzer", async () => {
    const { checker, fetchMock } = setup();
    const bare = { host: "renovate.example" };
    for (const method of ["GET", "POST", "DELETE"]) {
      const r = await checker.check({ method, pathname: "/mcp", headers: new Headers(bare) });
      expect(r).toEqual({ allow: true, user: null });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sperrt /mcpx, /mcp/ und /pull-requests ohne Sitzung weiterhin", async () => {
    const { checker, fetchMock } = setup();
    for (const pathname of ["/mcpx", "/mcp/", "/mcp/x", "/pull-requests"]) {
      const r = await checker.check({ method: "POST", pathname, headers: new Headers({ host: "renovate.example" }) });
      expect(r.allow).toBe(false);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("erkennt Agenten- und OAuth-Erkennungspfade genau", () => {
    expect(isAgentPath("/mcp")).toBe(true);
    expect(isAgentPath("/mcpx")).toBe(false);
    expect(isAgentPath("/mcp/")).toBe(false);
    expect(isOAuthDiscoveryPath("/.well-known/oauth-protected-resource/mcp")).toBe(true);
    expect(isOAuthDiscoveryPath("/.well-known/oauth-authorization-server")).toBe(true);
    expect(isOAuthDiscoveryPath("/.well-known/other")).toBe(false);
  });

});
