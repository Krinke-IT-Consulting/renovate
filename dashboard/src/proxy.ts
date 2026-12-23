import { NextResponse, type NextRequest } from "next/server";
import { getEnvFor } from "@/env";
import {
  USER_HEADER,
  createSessionChecker,
  isAgentPath,
  isOAuthDiscoveryPath,
  isStrippedHeader,
  type SessionChecker,
  type SessionResult,
} from "@/lib/session-check";

/**
 * Next 16 "Proxy" (früher Middleware, Node-Laufzeit): Jede Anfrage braucht eine gültige
 * Authentik-Sitzung, die das Dashboard selbst beim Outpost im internen Netz prüft (Change
 * authentik-login, design.md, Entscheidung 3).
 * Läuft ohne matcher auf alles, damit auch statische Dateien nur über den Login erreichbar sind.
 * Eingehende X-authentik-*-, Remote-*- und x-dashboard-user-Header werden entfernt; der Nutzer kommt
 * allein aus der Antwort des Outposts.
 * Ausnahmen ohne Outpost-Anfrage: GET /api/health, exakt /mcp (Token-Prüfung in der Route, Identitäts-Header
 * werden trotzdem entfernt, kein Nutzer gesetzt) und die OAuth-Erkennungspfade (404).
 */
let checker: SessionChecker | undefined;
let configLogged = false;

function getChecker(): SessionChecker | undefined {
  if (checker) return checker;
  try {
    checker = createSessionChecker({
      outpostUrl: getEnvFor("AUTHENTIK_OUTPOST_INTERNAL_URL").AUTHENTIK_OUTPOST_INTERNAL_URL,
    });
    return checker;
  } catch {
    if (!configLogged) {
      configLogged = true;
      console.error(
        "AUTHENTIK_OUTPOST_INTERNAL_URL ist nicht gesetzt oder ungültig: Alle Anfragen werden mit 403 abgewiesen.",
      );
    }
    return undefined;
  }
}

function denied() {
  // Bewusst ohne Details, damit nichts über die Konfiguration verraten wird.
  return new NextResponse("Zugriff verweigert", {
    status: 403,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

export async function proxy(request: NextRequest) {
  // OAuth-Erkennung gibt es nicht (Change agent-mcp-zugang): 404, ohne Outpost-Anfrage und ohne Konfiguration.
  if (isOAuthDiscoveryPath(request.nextUrl.pathname)) {
    return new NextResponse("Nicht gefunden", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
  let result: SessionResult;
  if (isAgentPath(request.nextUrl.pathname)) {
    // Braucht den Outpost nicht: Ohne Outpost-Konfiguration bleibt /mcp erreichbar, die Route prüft das Token.
    result = { allow: true, user: null };
  } else {
    const active = getChecker();
    if (!active) return denied();
    result = await active.check({
      method: request.method,
      pathname: request.nextUrl.pathname,
      search: request.nextUrl.search,
      headers: request.headers,
    });
  }
  if (!result.allow) return denied();

  const headers = new Headers(request.headers);
  for (const name of [...headers.keys()]) {
    if (isStrippedHeader(name)) headers.delete(name);
  }
  if (result.user) headers.set(USER_HEADER, result.user.user);
  return NextResponse.next({ request: { headers } });
}
