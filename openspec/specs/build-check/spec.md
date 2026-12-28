# build-check Specification

## Purpose

Ein zentraler, wiederverwendbarer Build-Check prüft in jedem angebundenen Repo, ob es nach einer
Änderung noch installiert, baut und seine Tests besteht. Er liefert den Status-Check, an dem das
Preset Automerge festmacht.

## Requirements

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
Python-, Go- und Docker-Projekt MUST als eigener, im Check benannter Teil geprüft werden;
Compose-Dateien prüft der Job `Erkennung`. Verzeichnisse wie `node_modules`, `.venv`, `vendor`, `dist`, `build` und die Pfade aus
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
- **THEN** prüft der Job `Erkennung` beide und nennt jede einzeln in seiner Zusammenfassung
- **AND** es entsteht kein eigener Compose-Job

### Requirement: Nichts erkannt ist ein Fehler
Findet der Build-Check kein prüfbares Projekt, MUST er fehlschlagen und das im Ergebnis benennen.
Sonst gäbe ein grüner, inhaltsleerer Check Automerge frei.

#### Scenario: Repo nur mit PowerShell-Skripten
- **WHEN** ein Repo ohne erkennbares Projekt den Build-Check aufruft
- **THEN** schlägt der Check mit der Meldung fehl, dass nichts Prüfbares gefunden wurde

### Requirement: Node-Projekte
Für ein Node-Projekt MUST der Build-Check den Paketmanager nach der Lockfile wählen und mit
eingefrorener Lockfile installieren, also ohne sie zu ändern. Danach MUST er die vorhandenen
Skripte `build`, `typecheck` und `lint` sowie `test` ausführen; `test` entfällt, wenn es fehlt, der
npm-Platzhalter ist oder `run-tests` aus ist.

#### Scenario: Projekt mit pnpm und .nvmrc
- **WHEN** ein Projekt `pnpm-lock.yaml` und `.nvmrc` hat
- **THEN** installiert der Build-Check mit pnpm in der Version aus `packageManager` und der
  Node-Version aus `.nvmrc`, ohne die Lockfile zu ändern

#### Scenario: Lockfile passt nicht zu package.json
- **WHEN** die Lockfile nicht zu `package.json` passt
- **THEN** schlägt der Install-Schritt fehl

#### Scenario: Expo-Projekt ohne Build- und Test-Skript
- **WHEN** ein Expo-Projekt nur ein `lint`-Skript und eine `tsconfig.json` hat
- **THEN** laufen Install, `lint` und `tsc --noEmit`, und kein nativer Build

#### Scenario: Platzhalter-Test
- **WHEN** das `test`-Skript der npm-Standard „Error: no test specified" ist
- **THEN** wird der Testschritt übersprungen und als übersprungen ausgewiesen

#### Scenario: Node-Version
- **WHEN** ein Node-Projekt geprüft wird
- **THEN** ist die Quelle der Node-Version `.nvmrc` oder `.node-version` des Projekts; fehlen beide,
  gilt die Eingabe `node-version`, sonst die aktuelle LTS

#### Scenario: Skripte nur wenn vorhanden
- **WHEN** ein Projekt nicht alle Skripte `build`, `typecheck` und `lint` hat
- **THEN** führt der Build-Check jeweils nur die vorhandenen aus

#### Scenario: Typecheck ohne Skript
- **WHEN** das Skript `typecheck` fehlt, das Projekt aber eine `tsconfig.json` hat
- **THEN** läuft `tsc --noEmit`

### Requirement: Python- und Go-Projekte
Python- und Go-Projekte MUST vom Build-Check installiert bzw. gebaut und geprüft werden. Tests MUST
laufen, wenn welche existieren und `run-tests` an ist. Die Einzelschritte je Sprache nennen die
Szenarien „Python-Schritte“ und „Go-Schritte“.

#### Scenario: Python-Projekt mit Syntaxfehler
- **WHEN** eine Python-Datei nicht kompiliert
- **THEN** schlägt der Check fehl, auch wenn es keine Tests gibt

#### Scenario: Go-Projekt mit Tests
- **WHEN** ein Go-Modul Dateien `*_test.go` enthält
- **THEN** läuft `go test ./...`, und ein fehlschlagender Test lässt den Check fehlschlagen

#### Scenario: Python-Schritte
- **WHEN** ein Python-Projekt geprüft wird
- **THEN** installiert der Build-Check die Abhängigkeiten mit uv (`uv sync --frozen --all-extras`,
  wenn `uv.lock` existiert) oder sonst per pip aus `pyproject.toml` bzw. `requirements*.txt`
- **AND** er kompiliert alle Quelldateien
- **AND** er führt `pytest` aus, wenn Tests existieren und `run-tests` an ist

#### Scenario: Go-Schritte
- **WHEN** ein Go-Projekt geprüft wird
- **THEN** nimmt der Build-Check die Go-Version aus `go.mod`
- **AND** er führt `go build ./...` und `go vet ./...` aus
- **AND** er führt `go test ./...` aus, wenn Testdateien existieren und `run-tests` an ist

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

### Requirement: Wegwerf-Postgres und Befehl vor den Tests
Ist `postgres` an, MUST für Node- und Python-Projekte eine leere Postgres-Datenbank in der Version
`postgres-version` auf `localhost:<postgres-port>` bereitstehen. Ihre Verbindungsdaten MUST die
Tests als `DATABASE_URL` und `PG*`-Variablen erhalten; es sind feste Testwerte ohne
Geheimnischarakter. Ist `pre-test-command` gesetzt, MUST er im Projektverzeichnis vor den Tests
laufen, und sein Fehlschlag MUST den Check fehlschlagen lassen.

#### Scenario: Prisma-Projekt mit Tests gegen Postgres auf Port 5433
- **WHEN** der Aufruf `postgres: true`, `postgres-port: 5433` und
  `pre-test-command: npx prisma migrate deploy` setzt
- **THEN** laufen die Migrationen und danach die Tests gegen die Wegwerf-Datenbank

### Requirement: Keine Secrets, minimale Rechte
Der Build-Check MUST ohne Secrets des aufrufenden Repos auskommen und MUST nur Leserechte auf den
Repo-Inhalt anfordern. Er MUST NOT Images veröffentlichen, Commits schreiben oder Kommentare
anlegen. Alle verwendeten Actions MUST auf Commit-Digests gepinnt sein.

#### Scenario: Aufruf aus einem PR eines Forks
- **WHEN** der Build-Check für einen PR aus einem Fork läuft
- **THEN** hat er keinen Zugriff auf Secrets und keine Schreibrechte

### Requirement: Aufruf-Vorlage und Versionierung
Das Repo MUST eine Aufruf-Vorlage `templates/build-check-caller.yml` bereitstellen. Sie ruft den
Build-Check bei Pull Requests, bei Pushes auf den Standard-Branch und von Hand auf. Laufen für
denselben Branch mehrere Läufe, MUST ein neuer Lauf den älteren abbrechen. Der Workflow MUST über
einen mitwandernden Major-Tag `v1` veröffentlicht werden; inkompatible Änderungen erhalten einen
neuen Major-Tag.

#### Scenario: Neue Version des Build-Checks
- **WHEN** eine kompatible Verbesserung als `v1.1.0` getaggt wird und `v1` auf denselben Commit
  zeigt
- **THEN** erhalten aufrufende Repos sie über einen Renovate-PR, der den gepinnten Digest anhebt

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
