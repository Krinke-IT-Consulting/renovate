import { createHash } from "node:crypto";

/**
 * Sitzungsprüfung beim Authentik-Outpost (Change authentik-login, design.md, Entscheidung 3): Das
 * Dashboard vertraut keinem eingehenden Header, sondern fragt für jede Anfrage den Outpost im
 * internen Netz, ob die Sitzung gültig ist. Reine Logik mit injizierbarem fetch und Uhr. Es werden
 * nie Cookie- oder Nutzerwerte geloggt.
 */

export const HEALTH_PATH = "/api/health";
/** Agenten-Endpunkt: statt der Sitzung gilt dort die Token-Prüfung der Route (Change agent-mcp-zugang, Entscheidung 3). */
export const MCP_PATH = "/mcp";
/** OAuth-Erkennungspfade (Präfixe): Der Proxy beantwortet sie selbst mit 404, ohne Outpost-Anfrage. */
export const OAUTH_DISCOVERY_PREFIXES = [
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-authorization-server",
] as const;
export const USER_HEADER = "x-dashboard-user";
/**
 * Endpunkt des Outposts für die Prüfung ohne Umleitung: Ohne gültige Sitzung antwortet er mit 401
 * (der Traefik-Endpunkt dagegen mit 302 auf die Anmeldung). Quelle: design.md, Entscheidung 3.
 */
export const OUTPOST_AUTH_PATH = "/outpost.goauthentik.io/auth/nginx";

/**
 * Header, die von außen kommen können und deshalb vor dem Weiterreichen entfernt werden:
 * alles unter `X-authentik-*` (auch frei wählbare `additionalHeaders` des Outposts bleiben so
 * draußen), die Header `Remote-*` der früheren Authelia-Anbindung und der eigene Nutzer-Header.
 */
export function isStrippedHeader(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.startsWith("x-authentik-") || lower.startsWith("remote-") || lower === USER_HEADER;
}

/** Exakt `/mcp`: weder `/mcp/` noch `/mcpx` noch Unterpfade. */
export function isAgentPath(pathname: string): boolean {
  return pathname === MCP_PATH;
}

export function isOAuthDiscoveryPath(pathname: string): boolean {
  return OAUTH_DISCOVERY_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

export type SessionUser = { user: string; name?: string; email?: string };

export type SessionResult =
  | { allow: true; user: SessionUser | null }
  | { allow: false };

export type SessionRequest = {
  method: string;
  pathname: string;
  search?: string;
  headers: Pick<Headers, "get">;
};

export type SessionCheckerOptions = {
  /** Basis-URL des Authentik-Outposts im internen Netz, z. B. http://renovate-authentik-outpost:9000 */
  outpostUrl: string;
  fetch?: typeof fetch;
  now?: () => number;
  cacheTtlMs?: number;
  maxEntries?: number;
  timeoutMs?: number;
  /** Fehlerausgabe ohne Werte; Standard: console.error. */
  logError?: (message: string) => void;
};

const LOG_INTERVAL_MS = 60_000;

export function createSessionChecker(options: SessionCheckerOptions) {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const ttl = options.cacheTtlMs ?? 30_000;
  const maxEntries = options.maxEntries ?? 500;
  const timeoutMs = options.timeoutMs ?? 3_000;
  const logError = options.logError ?? ((m: string) => console.error(m));
  const endpoint = `${options.outpostUrl.replace(/\/+$/, "")}${OUTPOST_AUTH_PATH}`;

  // Nur positive Ergebnisse; Map behält die Einfügereihenfolge, der älteste Eintrag steht vorn.
  const cache = new Map<string, { user: SessionUser; expires: number }>();
  let lastLogged = Number.NEGATIVE_INFINITY;

  function logUnreachable() {
    const t = now();
    if (t - lastLogged >= LOG_INTERVAL_MS) {
      lastLogged = t;
      logError("Authentik-Outpost nicht erreichbar oder Antwort nicht auswertbar: Anfragen werden mit 403 abgewiesen.");
    }
  }

  function remember(key: string, user: SessionUser) {
    cache.delete(key);
    while (cache.size >= maxEntries) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    cache.set(key, { user, expires: now() + ttl });
  }

  async function check(req: SessionRequest): Promise<SessionResult> {
    if (req.method === "GET" && req.pathname === HEALTH_PATH) {
      return { allow: true, user: null };
    }
    // Agenten-Endpunkt und OAuth-Erkennung: keine Outpost-Anfrage, kein Nutzer. Das Token prüft die Route.
    if (isAgentPath(req.pathname) || isOAuthDiscoveryPath(req.pathname)) {
      return { allow: true, user: null };
    }
    const cookie = req.headers.get("cookie");
    if (!cookie || cookie.trim() === "") return { allow: false };

    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "";
    const key = createHash("sha256").update(cookie).update("\n").update(host).digest("hex");

    const hit = cache.get(key);
    if (hit) {
      if (hit.expires > now()) return { allow: true, user: hit.user };
      cache.delete(key);
    }

    // Der nginx-Endpunkt liest die ursprüngliche Adresse aus X-Original-URL (forward.rs:33-37).
    // Bewusst kein Authorization-Header: Der Outpost würde ihn als Bearer- oder Basic-Anmeldung
    // auswerten (auth.rs:234-250); hier zählt allein die Sitzung per Cookie.
    const proto = req.headers.get("x-forwarded-proto") ?? "https";
    const uri = `${req.pathname}${req.search ?? ""}`;
    const forwarded: Record<string, string> = {
      Cookie: cookie,
      Accept: "application/json",
      "X-Original-URL": `${proto}://${host}${uri}`,
      "X-Forwarded-Method": req.method,
      "X-Forwarded-Proto": proto,
      "X-Forwarded-Host": host,
      "X-Forwarded-Uri": uri,
    };
    const forwardedFor = req.headers.get("x-forwarded-for");
    if (forwardedFor) forwarded["X-Forwarded-For"] = forwardedFor;

    let response: Response;
    try {
      response = await doFetch(endpoint, {
        method: "GET",
        headers: forwarded,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      logUnreachable();
      return { allow: false };
    }

    if (response.status !== 200) {
      // 401/403/3xx: Sitzung ungültig. 5xx (auch 500 bei nicht lesbarer X-Original-URL) deuten auf
      // ein Problem beim Outpost hin.
      if (response.status >= 500) logUnreachable();
      return { allow: false };
    }
    // 200 ohne Nutzernamen (z. B. Pfad auf der Ausnahmeliste oder ein Endpunkt des Outposts selbst,
    // forward.rs:212-218) ist keine Sitzung.
    const user = response.headers.get("x-authentik-username")?.trim();
    if (!user) return { allow: false };

    const result: SessionUser = { user };
    const name = response.headers.get("x-authentik-name")?.trim();
    const email = response.headers.get("x-authentik-email")?.trim();
    if (name) result.name = name;
    if (email) result.email = email;
    remember(key, result);
    return { allow: true, user: result };
  }

  return { check };
}

export type SessionChecker = ReturnType<typeof createSessionChecker>;
