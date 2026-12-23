# PR-Aktionen: Neu aufbauen und Schließen

Stand: Change `agent-mcp-zugang`, Tasks 4.1 bis 4.4.

## Bausteine

| Datei | Aufgabe |
|---|---|
| `dashboard/src/platform/types.ts` | `PlatformAdapter.requestChangeRequestRefresh` und `closeChangeRequest` |
| `dashboard/src/platform/github/adapter.ts` | GitHub-Umsetzung (`PATCH /repos/{o}/{r}/pulls/{n}`) |
| `dashboard/src/actions/core/pull-requests.ts` | `rebasePullRequestCore`, `closePullRequestCore` (Auslöser `actor` als Parameter) |
| `dashboard/src/actions/pull-requests.ts` | Server Actions `rebasePullRequest`, `closePullRequest` (Hüllen, `requireActor()`) |
| `dashboard/src/platform/pull-requests-runtime.ts` | Plattform je Prozess (GitHubAdapter bzw. E2E-Ersatz) |

## Verhalten

- **Neu aufbauen:** Der Adapter liest den PR frisch und ersetzt in der Zeile `- [ ] <!-- rebase-check -->…`
  das offene Häkchen durch `[x]`. Ergebnis `requested`, `already` (war gesetzt, kein Schreibaufruf) oder
  `unavailable` (Zeile fehlt, kein Schreibaufruf). Danach reiht der Kern über `triggerRepoRunCore` einen
  Lauf ein (`unchanged` ist in Ordnung); scheitert das, bleibt das Häkchen gesetzt und die Meldung ist eine Warnung.
  Commits, die jemand auf den Renovate-Branch gepusht hat, gehen beim Neuaufbau verloren.
- **Schließen:** Live-Prüfung des Stands (`getPullRequestState`), dann `state: "closed"` per PATCH, danach
  `pull_requests.state = 'closed'` samt AuditLog in einer Transaktion. Renovate schlägt die Version nicht erneut vor.
- **Nur Update-PRs:** Der Adapter lässt nur offene PRs durch, deren Head-Branch mit `renovate/` beginnt (nicht
  `renovate/configure`) und deren Autor der Bot der App ist; sonst `PlatformRejectedError`.
- **Live-Prüfung vorab:** Ist der PR inzwischen gemergt oder geschlossen, ändert der Kern nichts auf der Plattform,
  führt den Stand in der Datenbank nach und meldet den neuen Stand.

## AuditLog

| Aktion | Wann |
|---|---|
| `pr.rebase` / `pr.close` | Häkchen gesetzt bzw. PR geschlossen |
| `pr.rebase.skipped` / `pr.close.skipped` | nichts geändert: PR nicht offen, Häkchen schon gesetzt oder fehlt |
| `pr.rebase.failed` / `pr.close.failed` | unbekannter PR, Repo nicht erreichbar/archiviert, Plattform- oder Rechtefehler |

Ziel ist `owner/repo #nummer`, Auslöser der Nutzername bzw. `agent:<name>`. Dieselbe Namensgebung wie beim Merge
(`pr.merge.skipped`, `pr.merge.failed`).

## Rechte der GitHub App

Keine neuen Rechte gegenüber Onboarding und Merge, aber für beide Aktionen zwingend:

| Recht | Stufe | Wofür |
|---|---|---|
| Pull requests | Read & write | PR lesen, `body` ändern (Häkchen), `state` auf `closed` setzen; ebenso Merge und Rollout-PRs |
| Contents | Read & write | Merge, Rollout-Branches (nicht für diese beiden Aktionen) |
| Metadata | Read | immer |

Fehlt `Pull requests: write`, antwortet GitHub mit 403; der Adapter meldet dann „Der GitHub App fehlen in diesem Repo
Schreibrechte (Inhalte, Pull Requests oder Workflows) …“. Geprüft am 2026-12-23 über `gh api /apps/krinke-it-renovate`: Die App hat
`pull_requests: write` und `contents: write`; es sind keine neuen Rechte nötig.

## Oberfläche

- Oberfläche: `src/components/actions/pull-request-actions.tsx` (`RebaseAction`, `ClosePullRequestAction`), eingebunden in
  `PullRequestTable` (PR-Liste und Tabelle der Repo-Ansicht). Beide Knöpfe stehen bei jedem offenen Update-PR, unabhängig
  von der CI, als ruhige Knöpfe neben „Mergen“; mobil unter dem Mergen-Knopf nebeneinander.
- Dialoge: „Neu aufbauen“: „Renovate baut den Branch von <Repo> #<n> neu auf. Eigene Commits auf dem Branch gehen dabei
  verloren.“ „Schließen“: „<Repo> #<n> wird geschlossen, ohne zu mergen. Renovate schlägt diese Version nicht erneut vor.“
- Meldungen erscheinen im gemeinsamen Ergebnisfeld `MERGE_RESULT_KEY` der Seite. Ein erfolgreicher Neuaufbau schreibt
  `pr.rebase` und danach `job.trigger` (eingereihter Lauf) ins AuditLog.
- Auf der Tabelle ist die Spalte „Automerge“ jetzt erst ab `xl` sichtbar (vorher `lg`), weil die drei Knöpfe Platz brauchen.

## MCP-Werkzeuge

`rebase_pull_request` (Stufe 1) und `close_pull_request` (Stufe 3) rufen `rebasePullRequestCore` und
`closePullRequestCore` mit `agent:<Name>` als Auslöser auf. Katalog, Stufen und Fehlerverhalten: [agent-mcp.md](../agent-mcp.md).

## Tests

- `platform/github/adapter.test.ts` (Block „PR-Aktionen“): gesetzt, schon gesetzt, Häkchen fehlt, fremder Branch,
  `renovate/configure`, fremder Autor, nicht mehr offen, 403, Schließen.
- `actions/core/pull-requests.test.ts` (Postgres): Erfolg mit Auslöser, schon gesetzt, inzwischen gemergt, Audit auch
  bei Ablehnung, Lauf nicht einreihbar, Schließen mit Rechtefehler.
