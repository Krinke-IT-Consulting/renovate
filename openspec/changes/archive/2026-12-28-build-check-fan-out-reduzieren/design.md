# Design

## Context

Siehe proposal.md (Why). Ist-Zustand in `.github/workflows/build-check.yml`:

- `detect` (Erkennung) sucht die Projekte und schreibt je Ökosystem eine Matrix (`matrix_<kind>`, `has_<kind>`). Checkout mit Tiefe 1.
- `node`, `python`, `go`, `docker`, `compose` laufen je Matrix-Eintrag als eigener Job auf `ubuntu-latest`.
- Den Docker-Build-Kontext (`docker-context: auto`) bestimmt erst der Job `docker` im Schritt „Build-Kontext bestimmen“.
- Die Logik steht bewusst inline: Ein Reusable Workflow checkt das Repo des Aufrufers aus und kann keine Dateien aus diesem Repo lesen.
- GitHub rechnet je Job auf volle Minuten auf. Gemessen an einem vaultsync-Lauf: 9 Jobs, davon 7 unter einer Minute, zusammen 10 abgerechnete Minuten.
- Es gibt keine Pflicht-Checks über Branch-Schutz: Im Free-Plan sind sie für private Repos nicht verfügbar. Renovate mergt mit `platformAutomerge: false` selbst, sobald alle gemeldeten Checks grün sind. Wegfallende Check-Namen (Compose) brechen also keine Regel.

## Goals / Non-Goals

**Goals:**

- Deutlich weniger abgerechnete Minuten bei Renovate-PRs, ohne dass ein Fehler in einem tatsächlich geänderten Teil unentdeckt bleibt.
- Im Zweifel lieber zu viel prüfen als zu wenig (fail-safe).
- Die Logik bleibt inline und ohne zusätzliche Rechte (`contents: read`, keine API-Aufrufe mit Token).

**Non-Goals:**

- Abhängigkeiten zwischen Projekten auflösen (Workspaces, `replace` in `go.mod`, TS-Pfade auf Nachbarverzeichnisse). Dafür gibt es den Rückfall und `scope: all`.
- Ein Modus mit einem einzigen Job für alles. Er würde zwar noch mehr sparen, kostet aber Laufzeit und die getrennten Check-Namen.
- Caching (npm, uv, Docker-Layer). Das ist ein eigenes Thema.

## Decisions

### 1. Änderungsliste aus dem Merge-Commit statt über die API

Bei `pull_request` checkt `actions/checkout` den Merge-Commit `refs/pull/<n>/merge` aus. Sein erster Elternteil ist die Spitze des Basis-Branches. Mit `fetch-depth: 2` im Job `detect` liefert `git diff --name-only HEAD^1 HEAD` genau die Änderungen des PRs gegenüber dem aktuellen Basis-Stand.

- Alternative REST-API (`pulls/<n>/files`): Die braucht `pull-requests: read`, ist paginiert und auf 3.000 Dateien begrenzt. Abgelehnt, weil die Anforderung „nur Leserechte auf den Repo-Inhalt“ erhalten bleiben soll.
- Alternative `dorny/paths-filter` o. Ä.: Abgelehnt. Eine zusätzliche Fremd-Action, und die Filter müssten ohnehin dynamisch aus der Erkennung entstehen.
- Das Ereignis liest der Schritt über `github.event_name`. In einem Reusable Workflow ist das das Ereignis des Aufrufers. Wie alle Eingaben kommt es über `env:`.

### 2. Zwei Schritte: Änderungen bestimmen, dann erkennen

Ein neuer Schritt „Änderungen bestimmen“ schreibt die Liste nach `$RUNNER_TEMP/changed-files.txt` oder setzt einen Grund für die vollständige Prüfung (Ereignis kein PR, `scope: all`, Diff fehlgeschlagen, leere Liste). Der bestehende Schritt „Prüfbare Teile erkennen“ liest Pfad und Grund aus `env:`.

So lässt sich der Erkennungsschritt im Selbsttest mit einer vorgegebenen Änderungsliste ausführen, ohne einen echten PR (siehe Entscheidung 6).

### 3. Zuordnung: Präfix-Vergleich, Pfade relativ zur Repo-Wurzel

- Die Pfade aus `git diff` sind relativ zur Repo-Wurzel, Projektverzeichnisse relativ zu `working-directory`. Verglichen wird nach Umrechnung auf Repo-Wurzel-Pfade.
- Eine Datei berührt einen Teil, wenn sein Verzeichnis (bei Docker: sein Build-Kontext) ein Präfix des Dateipfads ist. Ein Teil im Wurzelverzeichnis `.` wird damit von jeder Änderung berührt.
- Teile an der Repo-Wurzel (Verzeichnis `.` oder Docker-Kontext `.`) werden von jeder Datei berührt und damit immer ausgewählt, machen eine Datei aber nicht zuordenbar. Sonst prüfte eine Änderung an einer Workflow-Datei in Repos mit Wurzel-Projekt oder Wurzel-Kontext nur diesen Teil, entgegen dem Szenario „Änderung an einer Workflow-Datei“. Bei Docker-Teilen zählt für die Zuordnung zusätzlich das Verzeichnis des Dockerfiles. (Klarstellung bei der Umsetzung.)
- Berührt eine Datei keinen Teil, gilt Rückfall auf alles. Dazu zählen auch Dateien außerhalb von `working-directory` und unter `exclude-paths`. Das ist bewusst konservativ: Workflows, Root-Konfiguration oder gemeinsame Verzeichnisse ohne eigenes Projekt lösen eine vollständige Prüfung aus.
- Gelöschte und umbenannte Dateien zählen mit beiden Pfaden (`--name-only` mit `--no-renames`).
- Die Matrizen enthalten danach nur die ausgewählten Teile. `has_<kind>` wird `false`, wenn von einem Ökosystem nichts ausgewählt ist. Der Job erscheint dann als übersprungen, und Renovate wertet einen übersprungenen Job nicht als Fehler.

### 4. Docker-Build-Kontext wandert in die Erkennung

Die Logik aus „Build-Kontext bestimmen“ (COPY/ADD-Quellen, Aufwärtssuche, `docker-context`) zieht unverändert in `detect` um. Sie schreibt den Kontext als Feld `context` in den Matrix-Eintrag. Der Job `docker` nutzt dieses Feld und nennt es weiter in seiner Zusammenfassung.

- Alternative: Docker-Teile immer prüfen. Abgelehnt, weil Docker-Builds in Monorepos die teuersten Jobs sind.
- Alternative: nur das Dockerfile-Verzeichnis betrachten. Abgelehnt, weil ein Kontext an der Repo-Wurzel dann Änderungen an mitkopierten Nachbarverzeichnissen übersähe (siehe Szenario „Dockerfile mit der Repo-Wurzel als Kontext“).

### 5. Compose-Prüfung im Job `detect`

`docker compose config --no-interpolate --quiet` läuft für jede erkannte Compose-Datei (mit ihren Override-Dateien wie bisher) direkt in `detect`. Das braucht wenige Sekunden. Docker Compose ist auf `ubuntu-latest` vorinstalliert.

- Der Schritt sammelt alle Fehler, meldet je Datei eine `::error file=…::`-Annotation und lässt den Job am Ende fehlschlagen. Ein Fehler in Datei A verdeckt Datei B also nicht.
- Compose läuft unabhängig von `scope` immer: Es ist billig, und so gibt es keine Sonderfälle bei der Auswahl.
- Der Job `compose` entfällt, die Ausgaben `matrix_compose` und `has_compose` ebenso.
- Alternative: Compose in die Auswahl einbeziehen und weiter als eigener Job. Abgelehnt, weil der Job selbst bei 5 Sekunden eine volle Minute kostet.

### 6. Selbsttest der Auswahl ohne echten PR

Ein neuer Job in `test-build-check.yml` (oder ein eigener Workflow mit denselben `paths`) zieht den `run`-Block des Schritts „Prüfbare Teile erkennen“ mit `yq` aus `build-check.yml` (auf `ubuntu-latest` vorinstalliert). Er führt ihn gegen ein Beispiel-Monorepo unter `tests/build-check/selection/` aus, mit vorgegebener Änderungsliste und `GITHUB_OUTPUT` in eine Datei. Danach vergleicht er die Matrizen mit erwarteten Werten.

So bleibt die Logik inline, und die geprüfte Fassung ist genau die ausgelieferte. Lokal ist der Test mit `bash tests/build-check/selection/run.sh` lauffähig.

## Risks / Trade-offs

- **[Risiko] Ein Projekt hängt von einem Nachbarprojekt ab** (z. B. `web` importiert aus `obsidian-plugin`), und ein PR ändert nur das Nachbarprojekt. Dann läuft der abhängige Teil nicht. → Push auf `main` prüft danach alles, sodass der Fehler spätestens dort sichtbar wird. Repos mit solchen Abhängigkeiten setzen `scope: all`. Die Doku nennt das ausdrücklich.
- **[Risiko] Automerge auf Basis einer Teilprüfung.** → Renovate-PRs ändern in aller Regel Manifest und Lockfile im Projektverzeichnis. Genau dieser Teil wird geprüft. Änderungen an Workflows oder Root-Dateien lösen den Rückfall aus.
- **[Trade-off] Wegfall der Compose-Check-Namen.** In der PR-Ansicht gibt es keinen Eintrag `compose · <dir>` mehr, Fehler stehen im Check `Erkennung`. Es gibt keine Pflicht-Checks, die davon abhängen.
- **[Risiko] Höhere Komplexität im Inline-Skript.** → Abgedeckt durch Selbsttest (Entscheidung 6) und unveränderte Fixture-Läufe.
- **[Risiko] Abweichendes Checkout-Verhalten** (z. B. ein Aufrufer setzt `ref` oder der PR hat Konflikte). → Hat `HEAD` keinen zweiten Elternteil oder schlägt der Diff fehl, greift der Rückfall auf alles.

## Migration Plan

1. Umsetzung auf einem Feature-Branch in diesem Repo. Der Selbsttest (Fixtures und Auswahl) muss grün sein.
2. Merge, danach ein neuer Tag `v1.<n>.0`, und `v1` auf denselben Commit verschieben (wie in `feature-documentation/build-check.md` beschrieben).
3. Aufrufende Repos erhalten die Version über Renovate-PRs, die den gepinnten Digest anheben. Diese PRs ändern eine Workflow-Datei, laufen also selbst noch vollständig.
4. Rückweg: `v1` auf den vorherigen Commit zurücksetzen, oder einzelne Repos setzen `scope: all`.
5. Kontrolle nach einer Woche: abgerechnete Minuten je Repo über `gh api /organizations/Krinke-IT-Consulting/settings/billing/usage/summary?repository=…` mit den Dezember-Werten vergleichen.
