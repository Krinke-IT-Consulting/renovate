# Design

## Context

Motivation und Umfang: siehe proposal.md. Anforderungen: Specs dieses Changes, vor allem `agent-access`.

Ausgangslage im Code:

- Das Dashboard kennt nur Server Actions (`src/actions/*.ts`) als dünne Hüllen um reine Logik in
  `src/actions/core/*` (`mergePullRequestCore`, `mergeAllGreenCore`, `triggerRepoRunCore`, `triggerAllRunsCore`,
  `runRolloutCore`, `setOwnCiCore`). Die Kernfunktionen bekommen Datenbank, Plattform bzw. CE-Client und den
  Auslöser (`actor`) von außen. Das AuditLog (`audit_log.actor`) ist freier Text.
- Lesende Abfragen liegen in `src/queries/*` (`loadOverview`, `listRepos`, `loadRepoDetail`,
  `listOpenPullRequests` mit `headSha` und `mergeMethods`, `listProblems`, `listJobs` mit `logExcerpt`).
- `src/proxy.ts` (Next 16 Proxy, Node-Laufzeit) prüft jede Anfrage beim Authentik-Outpost, entfernt Identitäts-Header
  und setzt `x-dashboard-user`; Ausnahme ist nur `GET /api/health` (`lib/session-check.ts`).
- Traefik: Router `renovate-dashboard` (Priorität 1, Middleware `renovate-authentik`), `renovate-webhook` und
  `renovate-outpost` (Priorität 100, ohne Forward-Auth).
- Paperclip (`v2026.1214.0`) bindet Remote-MCP-Server über „Connect your own MCP server“ an; Anmeldeart „Key or token“
  sendet den Wert im `Authorization`-Header und speichert ihn als Paperclip-Secret. Vor der Token-Eingabe prüft
  Paperclip die Adresse und sucht OAuth-Metadaten (RFC 9728, `/.well-known/oauth-protected-resource<pfad>`). Neue
  Werkzeuge sind dort bis zur Prüfung gesperrt, ändernde starten ausgeschaltet; Freigaben laufen über Policies.
- Der Change `authentik-login` ist im Code umgesetzt, aber nicht archiviert. Die Deltas für `access-protection` und
  `dashboard-app` hier bauen auf seinen Texten auf.

## Goals / Non-Goals

**Goals:**
- Ein MCP-Endpunkt, der ausschließlich vorhandene Kernlogik aufruft; keine zweite Implementierung von Merge, Lauf oder
  Rollout.
- Fail-closed an jeder Stelle: ohne gültiges Token keine Daten, außerhalb von `/mcp` ändert sich nichts.
- Stufen werden im Dashboard durchgesetzt, unabhängig davon, wie Paperclip eingestellt ist.

**Non-Goals:**
- Sitzungen, Server-Sent Events oder Benachrichtigungen vom Server an den Agenten.
- OAuth, Token-Ausgabe per API, Tokens je Repo.
- Ein eigener Dienst oder Container für MCP.

## Decisions

### 1. MCP im Dashboard, nicht als eigener Dienst
Der Endpunkt ist eine Route im Dashboard (`app/mcp/route.ts`, Node-Laufzeit, dynamisch). Er nutzt dieselbe Datenbank,
denselben Plattform-Adapter und denselben CE-Client wie die Server Actions.
*Alternative:* eigener Dienst mit Aufrufen der Dashboard-Logik über HTTP – verworfen: zweite Vertrauensgrenze, doppelte
Konfiguration, und die Kernlogik bräuchte eine eigene API.

### 2. Streamable HTTP, zustandslos, nur JSON
Transport ist MCP Streamable HTTP ohne Sitzungs-ID: jede `POST /mcp`-Anfrage wird für sich beantwortet, mit
JSON-Antwort statt Stream. `GET` und `DELETE` auf `/mcp` antworten 405. Je Anfrage entsteht eine Server-Instanz für
das geprüfte Token. Bibliothek: `@modelcontextprotocol/sdk` (1.32.x) mit dem Transport für Web-Standard-`Request`/
`Response`, der zu Next-Route-Handlern passt; Task 1.1 bestätigt, dass er in der gepinnten Version vorhanden ist.
Werkzeuge werden über die Low-Level-Schnittstelle (`tools/list`, `tools/call` als eigene Handler) bereitgestellt,
damit die Liste nach Stufe gefiltert und ein zu hoher Aufruf mit der nötigen Stufe beantwortet werden kann
(Spec „Stufen begrenzen die Werkzeuge“). Eingabeschemata sind zod-Schemata, als JSON-Schema ausgegeben.
*Alternativen:* eigenes JSON-RPC ohne SDK – verworfen wegen Protokollversionen und Konformität gegenüber Paperclip;
SSE-Transport – veraltet, und Sitzungen bringen hier nichts.

### 3. Ausnahme im Proxy, Prüfung in der Route
`lib/session-check.ts` bekommt eine zweite Ausnahme neben dem Healthcheck: der exakte Pfad `/mcp` und die
Präfixe `/.well-known/oauth-protected-resource` und `/.well-known/oauth-authorization-server`. Für diese Pfade fragt
der Proxy nicht beim Outpost, entfernt aber weiterhin alle Identitäts-Header und setzt keinen Nutzer. Die
OAuth-Pfade beantwortet der Proxy selbst mit 404. Die Token-Prüfung macht die Route `/mcp` vor jeder weiteren Arbeit
(`src/mcp/auth.ts`); ohne gültiges Token antwortet sie 401 mit `WWW-Authenticate: Bearer`.
*Alternative:* Token-Prüfung schon im Proxy – möglich, aber die Route bliebe trotzdem die einzige Stelle, die den Namen
des Tokens als Auslöser braucht; eine Prüfung an einer Stelle ist leichter zu testen. Die Route ist der einzige Weg zu
den Werkzeugen.

### 4. Token-Format und Speicherung
Wert: `rnv_mcp_` + 32 Zufallsbytes (base64url). Gespeichert: SHA-256 (hex) des ganzen Werts, eindeutig indiziert, und
die ersten 8 Zeichen nach dem Präfix zur Wiedererkennung. Ein langsamer Hash ist bei 256 Bit Zufall unnötig; die
Prüfung ist ein Lookup über den Hash, daher kein Zeitvergleich auf Klartext. Der `Authorization`-Header wird mit und
ohne `Bearer ` akzeptiert (Paperclip-Verhalten wird in der Abnahme bestätigt).

Neue Tabelle `agent_tokens`: `id`, `tenant_id` (FK, wie alle Daten mandantenfähig), `name`, `tier` (smallint,
Check 0–3), `token_hash` (unique), `token_prefix`, `created_by`, `created_at`, `expires_at` (null = unbegrenzt),
`revoked_at`, `revoked_by`, `last_used_at`. Eindeutigkeit des Namens unter aktiven Tokens prüft die Anlege-Logik in
einer Transaktion unter `pg_advisory_xact_lock` (ein Index kann „nicht abgelaufen“ nicht ausdrücken).
„Zuletzt genutzt“: ein bedingtes `UPDATE … WHERE last_used_at IS NULL OR last_used_at < now() - interval '1 minute'`.

### 5. Werkzeugkatalog und Abbildung auf die Kernlogik

| Stufe | Werkzeug | Grundlage | Kennzeichnung |
|---|---|---|---|
| 0 | `get_overview` | `loadOverview`, `loadSyncStamp` | lesend |
| 0 | `list_repos` | `listRepos` | lesend |
| 0 | `get_repo` | `loadRepoDetail` | lesend |
| 0 | `list_pull_requests` | `listOpenPullRequests` | lesend |
| 0 | `list_problems` | `listProblems` | lesend |
| 0 | `list_jobs` | `listJobs` (inkl. Logauszug) | lesend |
| 1 | `trigger_run` | `triggerRepoRunCore` | ändernd |
| 1 | `rebase_pull_request` | neu, Entscheidung 7 | ändernd |
| 2 | `merge_pull_request` | `mergePullRequestCore`, nur Patch/Minor | ändernd |
| 3 | `merge_pull_request` (jeder Typ) | dasselbe Werkzeug, Typprüfung entfällt | ändernd (siehe unten) |
| 3 | `merge_all_green` | `listBulkMergeCandidates` + `mergeAllGreenCore` | einschneidend |
| 3 | `close_pull_request` | neu, Entscheidung 7 | einschneidend |
| 3 | `trigger_all_runs` | `triggerAllRunsCore` | einschneidend |
| 3 | `onboard_repo`, `rollout_build_check` | `runRolloutCore` | einschneidend |
| 3 | `set_own_ci` | `setOwnCiCore` | einschneidend |

`merge_pull_request` gehört in der Liste zu Stufe 2; mit Stufe 2 prüft das Werkzeug vor dem Aufruf der Kernlogik den
Update-Typ aus der Datenbank, mit Stufe 3 nicht. Seine Kennzeichnung bleibt „ändernd“; Paperclip-Policies können
Major- und Sicherheits-Merges über das Argument nicht unterscheiden, deshalb empfiehlt die Doku für Agenten, die
Majors mergen dürfen sollen, ein eigenes Token der Stufe 3 mit „Ask first“ für dieses Werkzeug.
Kennzeichnung über MCP-Annotationen: lesend = `readOnlyHint: true`; ändernd = `readOnlyHint: false`,
`destructiveHint: false`; einschneidend = `destructiveHint: true`.

PRs adressieren Werkzeuge über `repo` (`owner/name`) und `number`; das Werkzeug sucht den offenen Update-PR in der
Datenbank (Spec „Nur bekannte Update-PRs und Repos“). Für den Merge nennt der Agent `expected_head_sha` aus
`list_pull_requests`; die erwartete Methode leitet das Werkzeug wie die Oberfläche aus den gespeicherten
Merge-Methoden ab (`preferredMergeMethod`), die Live-Prüfung vergleicht beides. Beim Sammel-Merge wählt das Dashboard
die Ziele selbst (wie die Oberfläche) mit dem gespeicherten Head-Commit als erwartetem Stand.

Ergebnisse: `ActionState` bzw. `MergeOutcome` werden als deutscher Text plus strukturierter Inhalt zurückgegeben;
Fehler als Werkzeugergebnis mit `isError: true`. Unerwartete Fehler ergeben die feste Rückfallmeldung, im Log nur
Werkzeugname, Auslöser und Fehlername.

### 6. Auslöser
`actor = "agent:" + token.name`. Die Kernfunktionen erhalten ihn wie heute den Nutzernamen; `requireActor()` bleibt
für Server Actions unverändert. Ein Agenten-Name kann im AuditLog nicht mit einem Authentik-Nutzer verwechselt werden.

### 7. Neue PR-Aktionen: neu aufbauen und schließen
Der `PlatformAdapter` erhält zwei plattformneutrale Methoden (GitLab kennt beides ebenso):
- `requestChangeRequestRefresh(conn, repo, number)`: liest den PR-Text, ersetzt das ungesetzte Rebase-Häkchen von
  Renovate (Zeile mit `<!-- rebase-check -->`) durch das gesetzte und schreibt den Text zurück. Ergebnis
  `requested`, `already` oder `unavailable`.
- `closeChangeRequest(conn, repo, number)`: schließt den Request; nur für Head-Branches mit dem Bot-Präfix
  `renovate/` (wie `deleteBranch` nur das Rollout-Präfix erlaubt).

Kernlogik in `src/actions/core/pull-requests.ts` mit Audit-Aktionen `pr.rebase` und `pr.close`. Schließen prüft
vorher live `getPullRequestState` und setzt danach `pull_requests.state = 'closed'`. Nach dem Setzen des Häkchens
reiht das Dashboard zusätzlich einen Lauf für das Repo ein (`unchanged` ist in Ordnung), damit der Neuaufbau nicht
davon abhängt, ob CE das PR-Bearbeiten-Ereignis per Webhook erhält. Oberfläche: Schaltflächen „Neu aufbauen“ und
„Schließen“ neben „Mergen“ in der PR-Liste und in der Repo-Ansicht, mit Bestätigungsdialog nach dem vorhandenen Muster.
Die GitHub App hat bereits Schreibrechte auf Pull Requests (Onboarding, Merge); Task 4.1 bestätigt das.

### 8. Token-Verwaltung in der Oberfläche
Neue Seite `/agenten` („Agenten-Zugänge“) mit Eintrag in der Navigation. Anlegen und Widerrufen sind Server Actions
(gleiche Herkunft, Bestätigungsdialog, AuditLog `agent_token.create` / `agent_token.revoke`). Den Klartext liefert
nur die Antwort der Anlege-Action an den Client; er wird nicht gespeichert, nicht geloggt und nach dem Schließen der
Anzeige verworfen. Gestaltung nach DESIGN.md; `/impeccable shape` vorab, `/impeccable audit` am Schluss.

### 9. Traefik
Neuer Router `renovate-mcp` mit Priorität 100 und
`Host(renovate.krinke-it.cloud) && (Path(/mcp) || PathPrefix(/.well-known/oauth-protected-resource) ||
PathPrefix(/.well-known/oauth-authorization-server))`, Service `renovate-dashboard`, ohne Forward-Auth, mit Middleware
`renovate-mcp-ratelimit` (Startwert: 60 Anfragen je Minute und Adresse, Burst 20). Der HTTP-Router leitet wie bisher auf
HTTPS um. `Path` ist exakt; `/mcpx` landet beim Dashboard-Router hinter Authentik.

## Risks / Trade-offs

- [Öffentlicher Pfad, nur durch das Token geschützt] → 256 Bit Zufall, Hash-Speicherung, Rate-Limit, Stufen,
  Widerruf mit sofortiger Wirkung, Vorgabe 90 Tage; „unbegrenzt“ nur mit ausdrücklichem Hinweis im Dialog.
- [Geleaktes Token der Stufe 3 kann mergen und schließen] → Live-Prüfungen und Branch-Schutz gelten weiter; Empfehlung
  in der Doku: Stufe-3-Werkzeuge in Paperclip auf „Ask first“, getrennte Tokens je Agent.
- [Neuaufbau verwirft Reparaturen] Hat ein Projekt-Agent auf den Renovate-Branch gepusht, baut Renovate den Branch beim
  Rebase-Häkchen neu auf und verwirft diese Commits → Beschreibung von `rebase_pull_request` und Doku warnen davor.
- [Sammel-Merge dauert bis 45 s] → bestehende Zeitgrenze von `mergeAllGreenCore`; die Antwort nennt nicht versuchte
  Ziele. Reicht Paperclips Zeitlimit nicht, zeigt das die Abnahme.
- [Paperclip interpretiert die 404 der OAuth-Erkennung anders als erwartet] → Abnahme (Task 8.2); ohne OAuth-Hinweis
  bietet Paperclip laut Doku die Eingabe von Key oder Headern an.
- [Abhängigkeit von `authentik-login`] → Archivierung erst nach `authentik-login`; die Archive-Prüfung meldet sonst
  die fehlende Requirement in `dashboard-app`.
- [Neue Abhängigkeit `@modelcontextprotocol/sdk`] → gepinnt, Renovate pflegt sie; die Nutzung beschränkt sich auf
  Transport und Protokoll-Handler.

## Migration Plan

1. Merge; Coolify-Deploy nur mit Freigabe. Die Migration legt `agent_tokens` an (rein additiv).
2. Ohne angelegtes Token ist `/mcp` erreichbar, liefert aber nur 401.
3. Abnahme mit einem Token der Stufe 0, danach Tokens für die eigentlichen Agenten.
4. Rückweg: alle Tokens widerrufen (sofort wirksam). Bei Bedarf Router-Labels entfernen und neu deployen; die Tabelle
   kann bleiben.

## Open Questions

- Rate-Limit-Werte: Startwert 60/min, Burst 20; nach den ersten Wochen anhand der Traefik-Logs nachstellen.
