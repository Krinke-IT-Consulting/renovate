# Spec Delta

## MODIFIED Requirements

### Requirement: Aufruf als wiederverwendbarer Workflow
Der Build-Check MUST als wiederverwendbarer GitHub-Actions-Workflow unter
`Krinke-IT-Consulting/renovate/.github/workflows/build-check.yml` aufrufbar sein. Er MUST aus
privaten Repos beider Owner nutzbar sein und ohne Pflicht-Eingaben funktionieren. Seine optionalen
Eingaben nennt das Szenario „Optionale Eingaben“.

#### Scenario: Aufruf ohne Eingaben
- **WHEN** ein Repo die Aufruf-Vorlage unverändert übernimmt
- **THEN** läuft der Build-Check für alle erkannten Projekte des Repos, bei Pull Requests
  eingeschränkt auf die betroffenen Projekte

#### Scenario: Privates Repo
- **WHEN** ein privates Repo von `Hiwamashi` den Workflow aufruft
- **THEN** startet der Lauf ohne Fehler wegen fehlenden Zugriffs

#### Scenario: Optionale Eingaben
- **WHEN** ein Repo den Workflow aufruft
- **THEN** kann es optional diese Eingaben setzen:
  - `working-directory`: Wurzel der Suche
  - `ecosystems`: Einschränkung auf bestimmte Ökosysteme
  - `node-version`: Node-Version
  - `exclude-paths`: auszuschließende Pfade
  - `run-tests`: Tests an- oder abschalten
  - `postgres`: Wegwerf-Postgres starten
  - `postgres-version`: Version der Postgres
  - `postgres-port`: Port der Postgres
  - `pre-test-command`: Befehl vor den Tests
  - `docker-context`: Build-Kontext der Dockerfiles: `auto`, `dockerfile` oder `repository`
  - `scope`: Auswahl der geprüften Teile bei Pull Requests: `changed` (Vorgabe) oder `all`

#### Scenario: Ungültiger Wert für scope
- **WHEN** der Aufruf `scope: some` setzt
- **THEN** schlägt der Check in der Erkennung mit einer Meldung fehl, die die erlaubten Werte nennt

### Requirement: Erkennung je Verzeichnis
Der Build-Check MUST die prüfbaren Projekte selbst erkennen, unterhalb von `working-directory` bis
zur Tiefe drei, anhand der Dateien aus dem Szenario „Erkennungsmerkmale“. Jedes geprüfte Node-,
Python-, Go- und Docker-Projekt MUST als eigener, im Check benannter Teil geprüft werden.
Compose-Dateien MUST im Job `Erkennung` geprüft und in dessen Zusammenfassung einzeln benannt
werden. Verzeichnisse wie `node_modules`, `.venv`, `vendor`, `dist`, `build` und die Pfade aus
`exclude-paths` MUST NOT durchsucht werden.

#### Scenario: Monorepo mit drei Ökosystemen
- **WHEN** ein Repo `web/package-lock.json`, `server/uv.lock` und `device/go.mod` enthält
- **THEN** entstehen drei Prüfteile: Node in `web`, Python in `server` und Go in `device`

#### Scenario: Ausgeschlossener Pfad
- **WHEN** `exclude-paths` den Pfad `tests/fixtures` enthält
- **THEN** wird darunter nichts geprüft

#### Scenario: Erkennungsmerkmale
- **WHEN** der Build-Check ein Verzeichnis untersucht
- **THEN** erkennt er Projekte an diesen Dateien:
  - Node: `package-lock.json`, `pnpm-lock.yaml`, `bun.lock`/`bun.lockb` oder `yarn.lock`
  - Python: `uv.lock`, `pyproject.toml` oder `requirements*.txt`
  - Go: `go.mod`
  - Docker: `Dockerfile`
  - Compose: `docker-compose*.y*ml` oder `compose*.y*ml`

#### Scenario: Zwei Compose-Dateien in einem Verzeichnis
- **WHEN** `deploy/` die Dateien `compose.yaml` und `compose.dev.yaml` enthält
- **THEN** prüft der Job `Erkennung` beide, nennt beide in seiner Zusammenfassung, und es entsteht
  kein eigener Compose-Job

### Requirement: Docker- und Compose-Dateien
Jedes geprüfte `Dockerfile` MUST gebaut werden, ohne das Image zu veröffentlichen; den Build-Kontext
bestimmt `docker-context`. Der gewählte Kontext MUST in der Zusammenfassung des Laufs stehen. Jede
Compose-Datei MUST bei jedem Lauf, unabhängig von `scope`, mit `docker compose config` geprüft
werden, ohne Variablen aufzulösen, damit fehlende Secrets kein Fehler sind. Eine ungültige
Compose-Datei MUST den Check fehlschlagen lassen und die Datei nennen.

#### Scenario: Basis-Image-Update bricht den Build
- **WHEN** ein Renovate-PR das Basis-Image eines Dockerfiles auf eine Version hebt, mit der der
  Build fehlschlägt
- **THEN** schlägt der Check fehl, und der PR wird nicht automatisch gemergt

#### Scenario: Dockerfile im Monorepo mit der Repo-Wurzel als Kontext
- **WHEN** `apps/api/Dockerfile` die Pfade `apps/api` und `packages/shared` kopiert, die nur von der
  Repo-Wurzel aus existieren
- **THEN** baut der Check mit der Repo-Wurzel als Kontext und nennt ihn in der Zusammenfassung

#### Scenario: Dockerfile mit eigenem Verzeichnis als Kontext
- **WHEN** `renovate-ce/Dockerfile` die Datei `config.js` aus seinem eigenen Verzeichnis kopiert
- **THEN** baut der Check mit `renovate-ce` als Kontext

#### Scenario: Compose-Datei mit Secret-Platzhaltern
- **WHEN** eine Compose-Datei `${SECRET}` ohne gesetzten Wert enthält
- **THEN** besteht die Prüfung, sofern die Datei sonst gültig ist

#### Scenario: Ungültige Compose-Datei bei einem PR ohne Compose-Änderung
- **WHEN** ein PR nur `web/package.json` ändert und `deploy/compose.yaml` ungültig ist
- **THEN** schlägt der Job `Erkennung` fehl und nennt `deploy/compose.yaml`

#### Scenario: Kontext bei auto
- **WHEN** `docker-context` den Wert `auto` (Vorgabe) hat
- **THEN** ist der Kontext das erste Verzeichnis vom Dockerfile aufwärts bis zur Repo-Wurzel, in dem
  alle Quellen der `COPY`- und `ADD`-Anweisungen existieren; ohne solche Quellen oder ohne Treffer ist
  es das eigene Verzeichnis des Dockerfiles

#### Scenario: Nicht berücksichtigte Quellen bei auto
- **WHEN** eine `COPY`- oder `ADD`-Anweisung Quellen aus anderen Build-Stufen (`--from`), mit
  Variablen, URLs oder Wildcards nennt
- **THEN** zählen diese Quellen bei `auto` nicht

#### Scenario: Feste Kontextwerte
- **WHEN** `docker-context` den Wert `dockerfile` oder `repository` hat
- **THEN** ist der Kontext bei `dockerfile` das Verzeichnis des Dockerfiles und bei `repository` die
  Repo-Wurzel

### Requirement: Selbsttest
Jede Änderung am Build-Check MUST in diesem Repo gegen Beispielprojekte aller unterstützten
Ökosysteme laufen. Die Auswahl der betroffenen Teile MUST zusätzlich gegen Beispiel-Änderungslisten
getestet werden. Ein Fehlschlag MUST den PR mit der Änderung als fehlerhaft markieren.

#### Scenario: Änderung bricht die Bun-Unterstützung
- **WHEN** ein PR den Build-Check so ändert, dass das Bun-Beispiel nicht mehr installiert
- **THEN** schlägt der Selbsttest für dieses Beispiel fehl

#### Scenario: Änderung bricht die Auswahl
- **WHEN** ein PR die Auswahl so ändert, dass eine Änderung an einer Workflow-Datei nicht mehr alle
  Teile auswählt
- **THEN** schlägt der Selbsttest der Auswahl fehl

## ADDED Requirements

### Requirement: Auswahl der geprüften Teile bei Pull Requests
Bei `pull_request` mit `scope: changed` MUST der Build-Check nur die Teile prüfen, die eine
geänderte Datei des PRs berührt. Ein Teil gilt als berührt, wenn die Datei in seinem Verzeichnis
liegt, bei Docker-Teilen in seinem Build-Kontext. In allen anderen Fällen MUST er alle erkannten
Teile prüfen.

#### Scenario: Renovate-PR in einem Projekt
- **WHEN** ein PR nur `web/package-lock.json` ändert und das Repo Node in `web` und `obsidian-plugin`, Python in `server` und Go in `device` hat
- **THEN** wird nur Node in `web` geprüft, die übrigen Teile sind übersprungen

#### Scenario: Dockerfile mit der Repo-Wurzel als Kontext
- **WHEN** ein PR nur `packages/shared/index.ts` ändert und `apps/api/Dockerfile` die Repo-Wurzel als Kontext hat
- **THEN** wird der Docker-Teil `apps/api` geprüft

#### Scenario: Push auf den Standard-Branch
- **WHEN** der Build-Check nach einem Push auf `main` läuft
- **THEN** prüft er alle erkannten Teile

#### Scenario: scope all
- **WHEN** der Aufruf `scope: all` setzt und ein PR nur ein Projekt berührt
- **THEN** prüft er alle erkannten Teile

### Requirement: Rückfall auf vollständige Prüfung
Bei `scope: changed` MUST der Build-Check alle erkannten Teile prüfen, wenn eine geänderte Datei
außerhalb aller Projektverzeichnisse und Docker-Build-Kontexte liegt, wenn die Änderungsliste leer
ist oder wenn sie sich nicht bestimmen lässt. Ein Teil MUST NOT übersprungen werden, nur weil die
Bestimmung der Änderungen fehlschlug.

#### Scenario: Änderung an einer Workflow-Datei
- **WHEN** ein PR nur `.github/workflows/build-check.yml` ändert
- **THEN** prüft der Build-Check alle erkannten Teile

#### Scenario: Änderungsliste nicht bestimmbar
- **WHEN** der Vergleich mit dem Basis-Commit fehlschlägt
- **THEN** prüft der Build-Check alle erkannten Teile und vermerkt den Grund in der Zusammenfassung

### Requirement: Ausweis der Auswahl in der Zusammenfassung
Die Zusammenfassung des Jobs `Erkennung` MUST den Auswahlmodus (`changed` oder `all`), den Grund
für eine vollständige Prüfung und für jeden erkannten Teil angeben, ob er geprüft oder übersprungen
wird.

#### Scenario: Übersprungene Teile
- **WHEN** bei einem PR zwei von fünf Teilen geprüft werden
- **THEN** listet die Zusammenfassung alle fünf Teile, zwei als geprüft und drei als übersprungen
