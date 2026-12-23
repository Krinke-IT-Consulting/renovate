# Tasks

Tests nur gezielt und mit `npx vitest run --maxWorkers=2 <pfad>`; die ganze Suite am Ende einer Gruppe ebenso mit
`--maxWorkers=2`.

## 1. Grundlagen

- [ ] 1.1 `@modelcontextprotocol/sdk` gepinnt in `dashboard/package.json` aufnehmen und prüfen, dass der Transport für
  Web-Standard-`Request`/`Response` und die Low-Level-Server-Schnittstelle in der Version vorhanden sind
  (`npm run typecheck` mit einem minimalen Import)
- [ ] 1.2 Tabelle `agent_tokens` in `src/db/schema.ts` (design.md, Entscheidung 4) und Migration mit
  `npm run db:generate`; prüfen: Migration läuft gegen eine leere Datenbank, Check auf `tier` 0–3 greift
- [ ] 1.3 `src/mcp/tokens.ts`: Erzeugen (Format, Hash, Präfix), Prüfen (Header mit/ohne `Bearer`, unbekannt,
  widerrufen, abgelaufen, unbegrenzt), `last_used_at` höchstens je Minute; Unit-Tests für alle Fälle, und ein Test,
  dass kein Token-Wert in Fehlern oder Logs auftaucht

## 2. Zugangsweg

- [ ] 2.1 `lib/session-check.ts` und `proxy.ts`: Ausnahme für exakt `/mcp` und die beiden OAuth-Präfixe, ohne
  Outpost-Anfrage, mit Entfernen der Identitäts-Header; OAuth-Pfade antworten 404. Tests: `/mcp` ohne Sitzung wird
  durchgelassen ohne Nutzer, `/mcpx` und `/pull-requests` bleiben gesperrt, gefälschte Header werden entfernt
- [ ] 2.2 Route `app/mcp/route.ts`: Token-Prüfung zuerst (401 mit `WWW-Authenticate: Bearer`, einheitlich für alle
  Gründe, auch bei Datenbankfehler), zustandsloser Transport, `GET`/`DELETE` 405. Tests: ohne Token, falsches,
  widerrufenes, abgelaufenes Token, Sitzungs-Cookie ohne Token, gültiges Token mit `initialize`

## 3. Werkzeuge

- [ ] 3.1 `src/mcp/registry.ts`: Werkzeuge mit Stufe, Kennzeichnung (Annotationen) und zod-Schema; `tools/list` nach
  Stufe gefiltert, `tools/call` über der Stufe mit Meldung zur nötigen Stufe; Fehlerabbildung (`isError`,
  Rückfallmeldung). Tests: Liste je Stufe 0–3, Aufruf über der Stufe, unbekanntes Werkzeug, kein Token-Werkzeug in
  irgendeiner Liste
- [ ] 3.2 Werkzeuge der Stufe 0 über `src/queries/*` (design.md, Entscheidung 5), mit Filtern für Repo, Typ und CI bei
  `list_pull_requests`. Tests gegen die vorhandenen Fixtures: rote PRs mit Head-Commit, Jobs mit Logauszug, keine
  AuditLog-Einträge durch Lesen
- [ ] 3.3 `trigger_run` (Stufe 1) über `triggerRepoRunCore` mit `agent:<name>`; Test: AuditLog `job.trigger` mit
  Agenten-Auslöser, unbekanntes Repo abgelehnt
- [ ] 3.4 `merge_pull_request`: Suche des offenen Update-PRs über `repo` + `number`, Typprüfung bei Stufe 2,
  erwartete Methode aus den gespeicherten Merge-Methoden, Aufruf von `mergePullRequestCore`. Tests: Patch mit Stufe 2
  gemergt, Major mit Stufe 2 abgelehnt (Hinweis Stufe 3), Major mit Stufe 3 gemergt, veralteter Head-Commit, fremder PR
- [ ] 3.5 Übrige Werkzeuge der Stufe 3 (`merge_all_green`, `trigger_all_runs`, `onboard_repo`,
  `rollout_build_check`, `set_own_ci`) über die Kernfunktionen; Tests je Werkzeug mit AuditLog-Auslöser und
  Ergebnistext
- [ ] 3.6 Doku `feature-documentation/agent-mcp.md` anlegen: Endpunkt, Stufen, Werkzeugkatalog mit Kennzeichnung,
  Fehlerverhalten; prüfen, dass jedes Werkzeug der Registry darin steht

## 4. PRs neu aufbauen und schließen

- [ ] 4.1 `PlatformAdapter` um `requestChangeRequestRefresh` und `closeChangeRequest` erweitern, GitHubAdapter
  umsetzen (Häkchen `<!-- rebase-check -->`, nur Head-Branches `renovate/`); Rechte der GitHub App für Pull Requests
  prüfen und in der Doku festhalten. Tests mit den GitHub-Fixtures: gesetzt, schon gesetzt, fehlt, fremder Branch
- [ ] 4.2 `src/actions/core/pull-requests.ts`: Neu aufbauen (plus Lauf einreihen) und Schließen (Live-Prüfung, Stand
  `closed` speichern) mit AuditLog `pr.rebase` / `pr.close`; Server Actions als Hüllen. Tests: inzwischen gemergt,
  Häkchen schon gesetzt, Audit auch bei Ablehnung
- [ ] 4.3 Schaltflächen „Neu aufbauen“ und „Schließen“ in PR-Liste und Repo-Ansicht mit Bestätigungsdialog (Hinweis beim
  Schließen: Renovate schlägt die Version nicht erneut vor); Playwright-Test der Dialoge
- [ ] 4.4 Werkzeuge `rebase_pull_request` (Stufe 1, Warnung zu verworfenen Commits in der Beschreibung) und
  `close_pull_request` (Stufe 3); Tests; Doku in `agent-mcp.md` und `feature-documentation` der PR-Aktionen ergänzen

## 5. Agenten-Zugänge in der Oberfläche

- [ ] 5.1 `/impeccable shape` für die Seite „Agenten-Zugänge“ (Liste, Anlegen, einmalige Anzeige, Widerruf); Ergebnis
  im Change festhalten
- [ ] 5.2 Seite `app/agenten/` mit Navigationseintrag; Server Actions Anlegen (Name, Stufe, 30/90/365 Tage/unbegrenzt,
  Vorgabe 90; Namensprüfung unter Advisory-Lock) und Widerrufen, AuditLog `agent_token.create`/`agent_token.revoke`;
  Unit-Tests der Actions, inklusive „Name vergeben“ und Hinweis bei „unbegrenzt“
- [ ] 5.3 Playwright: Anlegen zeigt den Wert genau einmal, nach Neuladen nur das Präfix; Widerruf ändert den Status;
  Screens für `e2e:screens` ergänzen
- [ ] 5.4 `/impeccable audit` der Seite, Befunde beheben; Doku der Seite in `agent-mcp.md`

## 6. Deployment

- [ ] 6.1 `deploy/docker-compose.yaml`: Router `renovate-mcp` (Priorität 100, Pfade laut design.md, Entscheidung 9)
  und Middleware `renovate-mcp-ratelimit`; prüfen mit `docker compose -f deploy/docker-compose.yaml config --quiet`
  und dass der Dashboard-Router unverändert die Authentik-Middleware trägt
- [ ] 6.2 `feature-documentation/betrieb-coolify.md` um Router, Rate-Limit und Rückweg ergänzen; `PROGRESS.md`
  aktualisieren

## 7. Einrichtung in Paperclip dokumentieren

- [ ] 7.1 Abschnitt „Paperclip anbinden“ in `agent-mcp.md`: Token anlegen, „Connect your own MCP server“ mit
  `https://renovate.krinke-it.cloud/mcp`, Anmeldeart „Key or token“, Werkzeuge prüfen und freigeben, empfohlene
  Einstellung je Werkzeug (Stufe 0–2 Allowed, Stufe 3 Ask first), ein Token je Agent

## 8. Abnahme (nach Merge und freigegebenem Deploy)

- [ ] 8.1 Negativproben von außen: `/mcp` ohne Token 401, `/.well-known/oauth-protected-resource/mcp` 404 ohne
  Umleitung, `/pull-requests` mit Token ohne Sitzung weiter zu Authentik, Rate-Limit liefert 429
- [ ] 8.2 Token der Stufe 0 anlegen, in Paperclip verbinden: Paperclip bietet „Key or token“ an, liest die Werkzeuge ein,
  stuft sie wie gekennzeichnet ein; ein Aufruf von `list_pull_requests` liefert Daten. Festhalten, ob Paperclip
  `Bearer ` voranstellt
- [ ] 8.3 Token der Stufe 2 für einen Test-Agenten: `trigger_run` und ein Merge eines grünen Patch-PRs (oder ein
  bewusst abgelehnter Merge mit veraltetem Head-Commit) mit `agent:<name>` im AuditLog; Test-Token danach widerrufen
  und prüfen, dass die nächste Anfrage 401 ergibt

## Workflow follow-up

- `authentik-login` muss vor diesem Change archiviert sein (Deltas für `access-protection` und `dashboard-app`).
- Danach `/opsx:archive agent-mcp-zugang`.
- In `kit-paperclip`: Verbindung und Agenten in der „Company-Konfiguration als Code“ bzw. `PROGRESS.md` nachziehen.
