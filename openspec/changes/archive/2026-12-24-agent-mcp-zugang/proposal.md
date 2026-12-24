# Proposal

## Why

Agenten in Paperclip (`https://paperclip.krinke-it.cloud`, Repo `kit-paperclip`) sollen die Renovate-Plattform nutzen:
Lage und PRs sehen, Läufe anstoßen, grüne PRs mergen und bei Bedarf eingreifen. Heute kennt das Dashboard nur Menschen
mit Browser-Sitzung (Authentik-Forward-Auth, eigene Prüfung beim Outpost, fail-closed); einen Zugang für Maschinen gibt
es nicht. Paperclip bindet eigene Remote-MCP-Server mit einem Token im `Authorization`-Header an und regelt jedes
Werkzeug einzeln (Allowed, Ask first, Off) mit Freigabe und Audit. Ein MCP-Endpunkt im Dashboard macht die vorhandene,
geprüfte Aktionslogik (Live-Prüfung vor dem Merge, AuditLog) für Agenten nutzbar, ohne sie zu umgehen.

## What Changes

- **MCP-Endpunkt** `/mcp` im Dashboard (Streamable HTTP, zustandslos). Werkzeuge in vier Stufen, jede schließt die
  darunterliegenden ein:
  - Stufe 0 *lesen*: Übersicht, Repos, Repo-Details, offene PRs, Probleme, Jobs mit Logauszug
  - Stufe 1 *anstoßen*: Renovate-Lauf für ein Repo, PR neu aufbauen lassen (Rebase-Häkchen)
  - Stufe 2 *mergen*: einzelnen Patch- oder Minor-PR mergen
  - Stufe 3 *eingreifen*: jeden Update-PR mergen, Sammel-Merge, PR schließen, Lauf für alle Repos, Onboarding-PR,
    Build-Check-Rollout, „eigene CI“ setzen
  Alle schreibenden Werkzeuge nutzen dieselbe Logik wie die Oberfläche (`src/actions/core/*`), mit denselben
  Live-Prüfungen; das AuditLog nennt den Agenten als Auslöser (`agent:<name>`).
- **Agenten-Zugänge** als neue Seite im Dashboard: Der Betreiber legt Tokens mit Name, Stufe und Gültigkeit
  (30, 90 als Vorgabe, 365 Tage oder unbegrenzt) an, sieht den Wert genau einmal, und kann sie widerrufen. Gespeichert
  wird nur ein Hash. Agenten können keine Tokens anlegen oder ändern.
- **Zugangsweg**: `/mcp` (und die OAuth-Erkennungspfade unter `/.well-known/`, die mit 404 antworten) laufen an
  Authentik vorbei direkt zum Dashboard, mit Rate-Limit in Traefik. Das Dashboard prüft dort statt der Sitzung das
  Token, fail-closed. Alle anderen Pfade bleiben unverändert hinter Authentik.
- **Neue Aktionen auch in der Oberfläche**: „PR neu aufbauen“ und „PR schließen“ gibt es bisher nicht. Sie kommen in die
  Oberfläche und als Werkzeug, damit Agenten nichts können, was der Betreiber selbst nicht kann. Das Schließen weist
  darauf hin, dass Renovate diese Version danach nicht erneut vorschlägt.
- **Doku** für die Einrichtung in Paperclip (MCP-Verbindung, Token als Secret, empfohlene Einstellung je Werkzeug).

Nicht Teil dieses Changes: GitHub-Zugang und Reparatur durch Projekt-Agenten (bindet Paperclip selbst an), Agenten,
Projekte und Skills in Paperclip, Sperrlisten einzelner Repos, das Werkzeug für den Schalter „automatisches Onboarding“.

## Capabilities

### New Capabilities
- `agent-access`: Maschinenzugang für Agenten über MCP: Token-Modell und -Verwaltung, Stufen, Werkzeugkatalog,
  Prüfung und Protokoll von Agenten-Aufrufen.

### Modified Capabilities
- `dashboard-actions`: Aktionen sind auch über MCP auslösbar (ohne Bestätigungsdialog, mit Agent als Auslöser); neue
  Aktionen „PR neu aufbauen“ und „PR schließen“.
- `dashboard-app`: Die Sitzungsprüfung nimmt `/mcp` und die OAuth-Erkennungspfade aus; dort gilt die Token-Prüfung.
- `access-protection`: `/mcp` und die OAuth-Erkennungspfade sind ohne Authentik-Login erreichbar.
- `platform-deployment`: Router für `/mcp` ohne Forward-Auth, mit Rate-Limit.

## Impact

- **Abhängigkeit:** Die Deltas für `access-protection` und `dashboard-app` bauen auf den Texten des Changes
  `authentik-login` auf (noch nicht archiviert, Rollout-Tasks 5.x offen). `authentik-login` MUST vor diesem Change
  archiviert werden.
- **Code:** `dashboard/src/proxy.ts` und `lib/session-check.ts` (Ausnahme `/mcp`), neue Route `app/mcp/`, neues
  Modul `src/mcp/` (Werkzeuge, Token-Prüfung), `PlatformAdapter` um „Request neu aufbauen lassen“ und „Request
  schließen“ erweitert (GitHubAdapter), neue Seite `app/agenten/`, Navigation.
- **Datenbank:** neue Tabelle für Agenten-Tokens, eine Migration; AuditLog unverändert.
- **Abhängigkeiten:** `@modelcontextprotocol/sdk` (neu, von Renovate gepflegt).
- **Deployment:** `deploy/docker-compose.yaml` (Traefik-Router und Rate-Limit-Middleware); keine neuen Umgebungsvariablen
  oder Secrets. Deploy in Coolify nur mit Freigabe des Betreibers.
- **Sicherheit:** ein zusätzlicher öffentlicher Pfad, geschützt allein durch das Token. Ein Token der Stufe 3 kann
  mergen und PRs schließen; deshalb kurze Gültigkeit als Vorgabe, Widerruf mit sofortiger Wirkung und die Empfehlung,
  Stufe-3-Werkzeuge in Paperclip auf „Ask first“ zu stellen.
- **Paperclip:** Verbindung „Connect your own MCP server“ mit „Key or token“; das Token liegt dort als Secret.
