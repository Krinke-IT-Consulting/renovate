# Agenten-Zugang über MCP

Stand: Change `agent-mcp-zugang`, Tasks 2.2, 3.1 bis 3.6, 4.4 (Werkzeuge) und 7.1. Die Seite „Agenten-Zugänge“ (Tokens
anlegen und widerrufen) steht im letzten Abschnitt.

Agenten (etwa in Paperclip) erreichen die Renovate-Plattform über einen MCP-Endpunkt des Dashboards. Der Endpunkt ruft
ausschließlich die vorhandene Kernlogik der Server Actions auf (kein zweiter Weg für Merge, Lauf oder Rollout) und
schreibt dasselbe AuditLog wie die Oberfläche, mit `agent:<Name des Tokens>` als Auslöser.

## Endpunkt

| Eigenschaft | Wert |
|---|---|
| Adresse | `https://renovate.krinke-it.cloud/mcp` |
| Transport | MCP Streamable HTTP, zustandslos (keine Sitzungs-ID), nur JSON-Antworten |
| Methoden | `POST`; `GET` und `DELETE` antworten 405 (`Allow: POST`) |
| Körper | genau eine JSON-RPC-Nachricht, höchstens 64 KiB; Batches (Arrays), zu große oder ungültige Körper ergeben 400. Grund: Ein Batch zählte für das Rate-Limit als eine Anfrage, der Transport führte aber bis zu 100 Aufrufe parallel aus |
| Anmeldung | `Authorization: Bearer rnv_mcp_…` (das Präfix `Bearer` ist optional) |
| OAuth | keine; `/.well-known/oauth-protected-resource…` und `/.well-known/oauth-authorization-server…` antworten 404 |
| Route | `dashboard/src/app/mcp/route.ts`, Logik in `dashboard/src/mcp/handler.ts` |

Der Proxy (`src/proxy.ts`) lässt `/mcp` ohne Authentik-Sitzung durch und entfernt dabei alle Identitäts-Header. Die
**Token-Prüfung in der Route ist die einzige Schranke**: Sie läuft vor jeder anderen Arbeit (auch vor der 405-Antwort).
Ohne gültiges Token antwortet der Endpunkt mit `401` und `WWW-Authenticate: Bearer`, einheitlich für fehlend, unbekannt,
widerrufen, abgelaufen und für jeden Fehler der Prüfung (auch Datenbank nicht erreichbar); die Antwort nennt keinen Grund.
Eine Authentik-Sitzung ersetzt kein Token. Token-Werte erscheinen in keinem Log und keiner Meldung.

Je Anfrage entsteht eine Server-Instanz für das geprüfte Token (`src/mcp/server.ts`); `tools/list` und `tools/call` sind
eigene Handler, damit die Liste nach Stufe gefiltert wird.

## Stufen

Jedes Token trägt genau eine Stufe; jede Stufe schließt die niedrigeren ein.

| Stufe | Name | Werkzeuge |
|---|---|---|
| 0 | lesen | Übersicht, Repos, PRs, Probleme, Läufe |
| 1 | anstoßen | Lauf für ein Repo, PR neu aufbauen |
| 2 | mergen | PR mergen, nur Patch und Minor |
| 3 | eingreifen | PR jedes Typs mergen, Sammel-Merge, PR schließen, Läufe für alle Repos, Onboarding, Build-Check, „eigene CI“ |

`tools/list` enthält nur Werkzeuge bis zur Stufe des Tokens. Ruft ein Agent ein höheres Werkzeug auf, wird nichts
ausgeführt, und die Meldung nennt die nötige Stufe. Es gibt kein Werkzeug, das Tokens, Stufen oder Einstellungen des
Dashboards betrifft; Tokens verwaltet nur der Betreiber in der Oberfläche.

## Werkzeugkatalog

Kennzeichnung über MCP-Annotationen: **lesend** = `readOnlyHint: true`; **ändernd** = `readOnlyHint: false`,
`destructiveHint: false`; **einschneidend** = `destructiveHint: true`. Quelle: `src/mcp/registry.ts` (Liste `TOOLS`).

| Stufe | Werkzeug | Kennzeichnung | Eingabe | Grundlage |
|---|---|---|---|---|
| 0 | `get_overview` | lesend | – | `loadOverview`, `loadSyncStamp` |
| 0 | `list_repos` | lesend | `query`, `onboarding`, `with_problems`, `own_ci` | `listRepos` |
| 0 | `get_repo` | lesend | `repo` | `loadRepoDetail` |
| 0 | `list_pull_requests` | lesend | `repo`, `types`, `ci`, `automerge`, `limit` | `listOpenPullRequests` |
| 0 | `list_problems` | lesend | `repo`, `kinds`, `limit` | `listProblems` (offene) |
| 0 | `list_jobs` | lesend | `repo`, `status`, `page`, `page_size` | `listJobs` (mit Logauszug) |
| 1 | `trigger_run` | ändernd | `repo` | `triggerRepoRunCore` |
| 1 | `rebase_pull_request` | ändernd | `repo`, `number` | `rebasePullRequestCore` |
| 2 | `merge_pull_request` | ändernd | `repo`, `number`, `expected_head_sha` | `mergePullRequestCore` |
| 3 | `merge_all_green` | einschneidend | – | `listBulkMergeCandidates` + `mergeAllGreenCore` |
| 3 | `close_pull_request` | einschneidend | `repo`, `number` | `closePullRequestCore` |
| 3 | `trigger_all_runs` | einschneidend | – | `triggerAllRunsCore` |
| 3 | `onboard_repo` | einschneidend | `repo` | `runRolloutCore` (Onboarding) |
| 3 | `rollout_build_check` | einschneidend | `repo` | `runRolloutCore` (Build-Check) |
| 3 | `set_own_ci` | einschneidend | `repo`, `value` | `setOwnCiCore` |

Lesende Werkzeuge ändern nichts und schreiben kein AuditLog.

### Besonderheiten

- **Ziele:** PRs und Repos nennt der Agent über `repo` (`owner/name`) und `number`, nie über interne IDs. Das Werkzeug sucht
  den **offenen Update-PR** bzw. das Repo in der Datenbank; was das Dashboard nicht kennt, wird als „Unbekanntes Ziel“
  abgelehnt (auch Repos mit `removed_at`).
- **`merge_pull_request`:** `expected_head_sha` ist der `headSha` aus `list_pull_requests`. Die erwartete Methode leitet
  das Werkzeug wie die Oberfläche aus den gespeicherten Merge-Methoden ab (`preferredMergeMethod`); die Live-Prüfung des
  Kerns vergleicht beides (CI, Konflikte, Branch-Schutz, Head-Commit). Mit Stufe 2 prüft das Werkzeug vorher den Update-Typ
  aus der Datenbank: nur `patch` und `minor`; `major`, `security`, `digest`, `lockfile` und `other` brauchen Stufe 3. Die
  Kennzeichnung bleibt „ändernd“ (eine Annotation je Werkzeug). Paperclip-Policies können Major- und Sicherheits-Merges
  über das Argument nicht unterscheiden: Für Agenten, die Majors mergen dürfen sollen, ein eigenes Token der Stufe 3
  ausstellen und dafür dieses Werkzeug auf „Ask first“ setzen.
- **`rebase_pull_request`:** Setzt das Rebase-Häkchen im PR-Text und reiht einen Lauf ein. **Achtung:** Renovate baut
  den Branch neu auf und verwirft Commits, die jemand auf den Renovate-Branch gepusht hat (etwa Reparaturen eines
  Projekt-Agenten). Die Beschreibung des Werkzeugs sagt das ausdrücklich.
- **`close_pull_request`:** Schließt ohne Merge; Renovate schlägt diese Version danach nicht erneut vor. Nur PRs mit
  Renovate-Branch (siehe [PR-Aktionen](dashboard/pr-aktionen.md)).
- **`merge_all_green`:** Das Dashboard wählt die Kandidaten selbst (grüne Patch- und Minor-PRs, höchstens 20) mit dem
  gespeicherten Head-Commit; die Zeitgrenze von etwa 45 Sekunden gilt wie in der Oberfläche. Die Antwort nennt gemergte und
  übersprungene PRs mit Grund und die Zahl der nicht versuchten.
- **`list_jobs`:** Ohne `repo` die Läufe der letzten 7 Tage, mit `repo` alle; der Logauszug ist auf 4000 Zeichen gekürzt.

## Antworten und Fehlerverhalten

- Jede Antwort hat einen deutschen Text und, wo sinnvoll, `structuredContent` (maschinenlesbar). Links stehen im Text und in
  `structuredContent.link`; Links innerhalb des Dashboards sind relativ (`/jobs?repo=…`).
- Fehler sind Werkzeugergebnisse mit `isError: true`: unbekanntes Werkzeug, Aufruf über der Stufe (Meldung nennt die
  nötige Stufe), ungültige Eingabe (nennt Feld und Regel, nie den Wert), unbekanntes Ziel, nicht gemergt (übersprungen
  oder fehlgeschlagen, mit Grund), Plattform oder Renovate CE nicht erreichbar bzw. nicht konfiguriert.
- Unerwartete Fehler ergeben die feste Meldung „Die Aktion ist fehlgeschlagen. Bitte versuchen Sie es erneut.“; im Log
  stehen nur Werkzeugname, Auslöser und Fehlername, keine Roh-Antworten und keine Token-Werte.
- Protokoll: Jeder ausgeführte ändernde oder einschneidende Aufruf steht im AuditLog mit `agent:<Name>` und denselben
  Aktionsnamen wie in der Oberfläche (`job.trigger`, `pr.rebase`, `pr.close`, `pr.merge`, `pr.merge_bulk`,
  `job.trigger_all`, `repo.own_ci`, Rollout-Einträge). Nicht ausgeführte Versuche stehen als `….skipped` bzw. `….failed`; lehnt die Stufe einen Merge ab (etwa ein Major mit Stufe 2), steht `pr.merge.skipped` mit dem Grund `(tier)`.
  Eine Ablehnung wegen zu niedriger Stufe führt nichts aus und schreibt keinen Eintrag.
- Das MCP-Protokoll selbst (falsche Methode, kaputtes JSON) beantwortet das SDK mit JSON-RPC-Fehlern; ohne `Accept`
  für `application/json` und `text/event-stream` antwortet es 406.

## Paperclip anbinden

Voraussetzung: Das Dashboard ist deployt und der Betreiber ist in der Oberfläche angemeldet.

1. **Token anlegen:** Im Dashboard unter „Agenten-Zugänge“ ein Token anlegen: Name des Agenten (wird zum Auslöser
   `agent:<Name>`), Stufe, Gültigkeit (Vorgabe 90 Tage). Den Wert **sofort kopieren**, er wird nur einmal angezeigt. **Ein
   Token je Agent**, damit Widerruf und AuditLog einzelne Agenten treffen.
2. **Server verbinden:** In Paperclip „Connect your own MCP server“ wählen und `https://renovate.krinke-it.cloud/mcp`
   eintragen. Paperclip sucht beim Prüfen OAuth-Metadaten (`/.well-known/oauth-protected-resource/mcp`); das Dashboard
   antwortet 404, daraufhin bietet Paperclip die Eingabe eines Tokens an.
3. **Anmeldeart:** „Key or token“ wählen und den Tokenwert einfügen. Paperclip sendet ihn im `Authorization`-Header
   (mit oder ohne `Bearer `, beides wird akzeptiert) und speichert ihn als Paperclip-Secret.
4. **Werkzeuge prüfen und freigeben:** Paperclip liest die Werkzeuge ein; neue sind dort bis zur Prüfung gesperrt, ändernde
   starten ausgeschaltet. Die Kennzeichnung (lesend, ändernd, einschneidend) kommt aus den Annotationen oben. Es erscheinen
   nur Werkzeuge bis zur Stufe des Tokens.
5. **Empfohlene Einstellung je Werkzeug:**

   | Stufe | Werkzeuge | Policy in Paperclip |
   |---|---|---|
   | 0 | `get_overview`, `list_repos`, `get_repo`, `list_pull_requests`, `list_problems`, `list_jobs` | Allowed |
   | 1 | `trigger_run`, `rebase_pull_request` | Allowed |
   | 2 | `merge_pull_request` | Allowed (Token der Stufe 2 mergt nur Patch und Minor) |
   | 3 | `merge_all_green`, `close_pull_request`, `trigger_all_runs`, `onboard_repo`, `rollout_build_check`, `set_own_ci` (und `merge_pull_request` bei einem Token der Stufe 3) | Ask first |

   Die Policies sind eine zweite Sicherung; die Stufe des Tokens setzt das Dashboard unabhängig davon durch.
6. **Prüfen:** Mit einem Token der Stufe 0 `list_pull_requests` aufrufen. Beim Widerruf eines Tokens in der Oberfläche
   lehnt der Endpunkt schon die nächste Anfrage mit 401 ab.

Hinweis zum Zeitlimit: Der Sammel-Merge läuft bis zu etwa 45 Sekunden; reicht Paperclips Zeitlimit dafür nicht, zeigt das die
Abnahme (Task 8.2).

## Seite Agenten-Zugänge

### Zweck
Unter `/agenten` legt der Betreiber Zugänge (Tokens) für Agenten an, sieht alle Zugänge und widerruft sie. Nur diese Seite
kann Tokens anlegen oder widerrufen; sie ist nur mit gültiger Authentik-Sitzung erreichbar. Agenten-Tokens kommen am Proxy
nicht dorthin (der Proxy lässt nur `/mcp` und die OAuth-Pfade ohne Sitzung durch, alles andere verlangt die Sitzung).
Navigationseintrag: „Agenten“.

### Dateien
- `src/app/agenten/page.tsx` (Server-Komponente, `loading.tsx`, `error.tsx`)
- `src/components/agents/agent-token-form.tsx`: Formular, Bestätigungsdialog, einmalige Anzeige (Client)
- `src/components/agents/agent-token-table.tsx`: Liste und Widerruf (Client, `DataTable`)
- `src/actions/agent-tokens.ts`: Server Actions `createAgentToken`, `revokeAgentToken`
- `src/actions/core/agent-tokens.ts`: Logik (`createAgentTokenCore`, `revokeAgentTokenCore`), Tests daneben
- `src/queries/agent-tokens.ts`: `listAgentTokens` (nie Hash oder Wert), `statusOf`
- `src/domain/agent-tokens.ts`: Stufen, Gültigkeiten, Namensregel, Texte (gemeinsam für Server und Oberfläche)
- UI-Entscheidungen: `openspec/changes/agent-mcp-zugang/ui-shape.md`

### Felder beim Anlegen
| Feld | Regel |
|---|---|
| Name | 1 bis 64 Zeichen: Buchstaben, Ziffern, Leerzeichen, Punkt, Unterstrich, Bindestrich; muss mit Buchstabe oder Ziffer beginnen; unter aktiven Zugängen eindeutig. Er steht als `agent:<name>` im AuditLog. |
| Stufe | 0 Lesen, 1 Anstoßen, 2 Mergen, 3 Eingreifen (Vorgabe 0, geringstes Recht); jede Stufe erklärt ihre Wirkung im Formular |
| Gültigkeit | 30, 90 (Vorgabe), 365 Tage oder unbegrenzt; bei „unbegrenzt“ steht ein Hinweis am Feld und im Dialog |

Aktiv heißt: nicht widerrufen und nicht abgelaufen. Die Namensprüfung läuft in einer Transaktion unter
`pg_advisory_xact_lock(hashtext('agent_tokens.name'))`; gleichzeitiges Anlegen desselben Namens erzeugt genau einen Zugang.
Ist der Name vergeben, entsteht nichts, und die Meldung nennt den Grund.

### Einmalige Anzeige
Die Server Action `createAgentToken` erzeugt den Wert mit `generateToken()` (`src/mcp/tokens.ts`), speichert nur Hash und
Präfix und gibt den Klartext genau einmal in ihrer Antwort zurück. Die Oberfläche hält ihn nur im Komponentenzustand und
zeigt ihn mit „Wert kopieren“ und „Fertig“. Nach „Fertig“, Neuladen oder Seitenwechsel ist er weg; die Liste zeigt nur das
Präfix (`rnv_mcp_<8 Zeichen>…`). Der Wert steht in keinem Log, keinem AuditLog-Eintrag und keiner Fehlermeldung; das Log
einer fehlgeschlagenen Action nennt nur die Fehlerklasse.

### Liste und Widerruf
Spalten: Name, Stufe, Kennung (Präfix), Läuft ab („läuft nicht ab“), Zuletzt genutzt („noch nie“), Status (Aktiv,
Abgelaufen, Widerrufen), Aktion. Aktive zuerst, dann nach Anlage absteigend. „Widerrufen“ öffnet einen Bestätigungsdialog und
sperrt den Zugang sofort (`revoked_at`, `revoked_by`); die nächste Anfrage mit dem Token wird abgelehnt. Ein zweiter
Widerruf ist eine neutrale Meldung ohne neuen AuditLog-Eintrag.

### AuditLog
| Aktion | Auslöser | Ziel |
|---|---|---|
| `agent_token.create` | Nutzername aus der Sitzung | `agent:<name> (Stufe n (…), läuft ab TT.MM.JJJJ)` bzw. `läuft nicht ab` |
| `agent_token.revoke` | Nutzername aus der Sitzung | `agent:<name>` |

Abgebrochene Dialoge und abgelehnte Eingaben (Name vergeben, ungültig) schreiben nichts.

### Tests
- `src/actions/core/agent-tokens.test.ts` (Postgres, `DATABASE_URL`): Anlegen, Gültigkeiten, Hash/Präfix, Name vergeben,
  Namensfreigabe nach Widerruf/Ablauf, Parallelität, ungültige Eingaben, Widerruf, Liste.
- `e2e/agenten.spec.ts`: Anlegen mit einmaliger Anzeige, Präfix nach Neuladen, Name vergeben, unbegrenzt, Widerruf, Ablauf,
  Handy. `e2e/pr-aktionen.spec.ts`: Dialoge und Ausführung von „Neu aufbauen“ und „Schließen“.

## Tests

- `src/mcp/registry.test.ts`: Liste je Stufe 0 bis 3, Annotationen, Aufruf über der Stufe, unbekanntes Werkzeug, ungültige
  Eingabe, kein Token-Werkzeug, jedes Werkzeug der Registry steht in dieser Datei.
- `src/mcp/handler.test.ts`: 401 für ohne, falsches, widerrufenes, abgelaufenes Token, Datenbankfehler und Sitzungs-Cookie;
  405 für `GET`/`DELETE`; `initialize`, `tools/list` und `tools/call` mit gültigem Token (Postgres, ohne
  `DATABASE_URL` übersprungen).
- `src/mcp/tools.test.ts` (Postgres): Werkzeuge der Stufen 0 bis 3 mit AuditLog-Auslöser und Ergebnistext.
