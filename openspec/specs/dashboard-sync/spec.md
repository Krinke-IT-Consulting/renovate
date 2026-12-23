# dashboard-sync Specification

## Purpose

Abgleich des Dashboards mit der Code-Plattform (GitHub) und mit Renovate CE. Er hält Repos, PRs,
Jobs und Probleme in der eigenen Datenbank aktuell, plattformneutral und schonend für Rate-Limits.

## Requirements

### Requirement: Plattformzugriff über eine neutrale Schnittstelle
Alle Zugriffe auf die Code-Plattform MUST über eine plattformneutrale Schnittstelle laufen. Im MVP
gibt es nur die GitHub-Implementierung. Typen und Datenmodell MUST NOT GitHub-spezifische Begriffe
enthalten, die eine spätere GitLab-Implementierung nicht erfüllen kann. Die Anmeldung an GitHub
MUST über die GitHub App der Plattform laufen. App-ID, Private Key und Installation-Tokens MUST NOT
geloggt oder in Fehlermeldungen ausgegeben werden.

#### Scenario: Neue Installation
- **WHEN** die GitHub App in einem weiteren Owner installiert wird
- **THEN** legt der nächste Abgleich dafür eine PlatformConnection an und liest dessen Repos

### Requirement: Abgleich mit der Plattform
Der Abgleich MUST etwa alle fünf Minuten für jede Installation Repos, Konfigurations- und
Build-Check-Dateien, offene Renovate-PRs und den Link zum Dependency-Dashboard-Issue lesen (siehe
Szenario „Gelesene Daten“). Er MUST bedingte Anfragen nutzen, damit unveränderte Daten kein
Rate-Limit verbrauchen. Archivierte Repos MUST als archiviert geführt werden und in keine Zählung
offener Arbeit eingehen. PRs, die nicht mehr offen sind, MUST mit ihrem Endzustand gespeichert werden.

#### Scenario: Unveränderte Repos
- **WHEN** sich seit dem letzten Abgleich nichts geändert hat
- **THEN** antwortet GitHub mit „nicht geändert“, und der Abgleich verbraucht dafür kein Kontingent

#### Scenario: PR gemergt
- **WHEN** ein offener Renovate-PR auf GitHub gemergt wird
- **THEN** führt das Dashboard ihn nach dem nächsten Abgleich als gemergt mit Zeitpunkt

#### Scenario: Gelesene Daten
- **WHEN** der Abgleich eine Installation liest
- **THEN** liest er alle Repos mit Default-Branch und Archiv-Status
- **AND** ob `renovate.json` (oder eine andere von Renovate erkannte Konfigurationsdatei) im
  Default-Branch liegt
- **AND** ob die Build-Check-Aufrufdatei im Default-Branch liegt und den zentralen Workflow aufruft
- **AND** alle offenen Renovate-PRs mit Update-Typ, Paketen, CI-Status und Automerge
- **AND** den Link zum Dependency-Dashboard-Issue

### Requirement: Update-Typ und Status ableiten
Der Update-Typ eines Renovate-PRs MUST aus seinen Labels folgen: `security` vor `major`, `minor`,
`patch`, `digest`, `lockfile`, sonst `other`. Der CI-Status MUST aus Checks und Commit-Status des
letzten Commits folgen: `failure`, wenn einer fehlschlägt, `pending`, wenn einer läuft, `success`,
wenn alle bestanden sind, `none` ohne Checks.

#### Scenario: Sicherheitsupdate als Major
- **WHEN** ein PR die Labels `security` und `major` trägt
- **THEN** führt das Dashboard ihn als Sicherheitsupdate

#### Scenario: Quell-Repo des Build-Checks
- **WHEN** das Repo `Krinke-IT-Consulting/renovate` im Default-Branch einen Workflow mit
  `uses: ./.github/workflows/build-check.yml` enthält
- **THEN** ist sein Build-Check-Status `active`, auch ohne Aufrufdatei `build-check.yml`

#### Scenario: Repo ohne Checks
- **WHEN** der letzte Commit eines Renovate-PRs weder Checks noch Commit-Status hat
- **THEN** ist sein CI-Status `none`

#### Scenario: Update-Typ nach Vorrang
- **WHEN** ein PR mehrere Update-Typ-Labels trägt
- **THEN** gilt die Reihenfolge `security`, `major`, `minor`, `patch`, `digest`, `lockfile`, und ohne
  eines dieser Labels `other`

### Requirement: Onboarding-Status ableiten
Der Onboarding-Status eines Repos MUST `onboarded` sein, wenn eine Renovate-Konfiguration im
Default-Branch liegt, `pr_open`, wenn ein offener Onboarding-PR des Dashboards existiert,
`disabled`, wenn Renovate CE ein Repo mit Konfiguration als deaktiviert meldet, sonst `none`.

#### Scenario: Deaktiviertes Repo mit Konfiguration
- **WHEN** eine Renovate-Konfiguration vorliegt, Renovate CE das Repo aber als deaktiviert meldet
  (etwa `"enabled": false`)
- **THEN** ist der Onboarding-Status `disabled`

#### Scenario: Repo ohne Konfiguration
- **WHEN** Renovate CE ein Repo ohne Konfiguration wegen `requireConfig: required` ebenfalls als
  `disabled` meldet
- **THEN** gilt der Onboarding-Status trotzdem als `none`

### Requirement: Build-Check-Status ableiten
Der Build-Check-Status eines Repos MUST `active` sein, wenn die Aufrufdatei im Default-Branch liegt,
`pr_open`, wenn ein offener Rollout-PR existiert, `own_ci`, wenn der Betreiber das Repo als „eigene
CI“ markiert hat, sonst `missing`. Im Quell-Repo des Build-Checks gilt ebenso ein lokaler Aufruf als
`active`.

#### Scenario: Lokaler Aufruf im Quell-Repo
- **WHEN** das Quell-Repo `Krinke-IT-Consulting/renovate` einen Workflow enthält, der den Build-Check
  lokal aufruft (`uses: ./.github/workflows/build-check.yml`, dort `build-check-self.yml`)
- **THEN** ist sein Build-Check-Status `active`
### Requirement: Abgleich mit Renovate CE
Der Abgleich MUST etwa jede Minute über die interne API von Renovate CE die laufenden und wartenden
Jobs, je Repo die Job-Historie und den Repo-Status lesen. Die API MUST mit dem Server-Secret über
das interne Netz angesprochen werden. Jobs MUST mit ihrer CE-Job-ID eindeutig gespeichert werden. Der
Grund MUST auf `schedule`, `webhook` oder `manual` abgebildet werden.

#### Scenario: Job abgeschlossen
- **WHEN** ein Job von Renovate CE fehlschlägt
- **THEN** zeigt das Dashboard ihn nach spätestens zwei Minuten als fehlgeschlagen, mit Dauer und
  Log-Auszug

#### Scenario: Geplanter Lauf
- **WHEN** Renovate CE einen Job mit dem Grund `schedule-all` ausführt
- **THEN** führt das Dashboard ihn mit dem Auslöser `schedule`

#### Scenario: Gelesene Job-Historie
- **WHEN** der Abgleich die Job-Historie eines Repos liest
- **THEN** übernimmt er je Job Grund, Status, Start- und Endzeit

#### Scenario: Job mit Fehler
- **WHEN** ein beendeter Job mit Fehler gespeichert wird
- **THEN** wird dazu ein gekürzter Log-Auszug gespeichert, der nur Warnungen und Fehler enthält

### Requirement: Probleme ableiten
Nach jedem Abgleich MUST das Dashboard die offenen Probleme je Repo neu bewerten, nach den Arten und
Bedingungen aus dem Szenario „Problemarten“. Ein Problem MUST beim ersten Auftreten mit Zeitpunkt
angelegt und bei jedem weiteren Abgleich bestätigt werden. Trifft die Bedingung nicht mehr zu, MUST es
mit Zeitpunkt als behoben markiert werden, statt gelöscht zu werden. Archivierte Repos MUST NOT
Probleme haben.

#### Scenario: Roter Build behoben
- **WHEN** ein Renovate-PR mit roter CI nach einem neuen Commit grün wird
- **THEN** ist das Problem `ci_red` nach dem nächsten Abgleich als behoben markiert

#### Scenario: Repo mit eigener CI
- **WHEN** ein onboardetes Repo als „eigene CI“ markiert ist
- **THEN** entsteht kein Problem `missing_build_check`

#### Scenario: Problemarten
- **WHEN** das Dashboard die Probleme eines Repos bewertet
- **THEN** gilt `config_error`, wenn Renovate CE das Repo als fehlgeschlagen meldet oder der letzte
  Job mit einem Konfigurationsfehler endete
- **AND** `lockfile_failure`, wenn der letzte Job Fehler beim Aktualisieren von Lockfiles meldet
- **AND** `job_failed`, wenn der letzte Job fehlgeschlagen ist und kein spezifischeres Problem
  vorliegt
- **AND** `stale_pr`, wenn ein Renovate-PR länger als 14 Tage offen ist, ein Sicherheitsupdate länger
  als 7 Tage
- **AND** `ci_red`, wenn ein offener Renovate-PR den CI-Status `failure` hat
- **AND** `missing_build_check`, wenn das Repo onboardet ist und der Build-Check-Status `missing` ist

### Requirement: Genau ein Abgleich gleichzeitig
Es MUST zu jeder Zeit höchstens ein Abgleich je Quelle laufen, auch wenn mehrere Instanzen des
Dashboards laufen. Ein Abgleich, der länger dauert als sein Intervall, MUST NOT einen zweiten
parallel auslösen. Ein Fehler beim Abgleich eines Repos MUST NOT den Abgleich der übrigen Repos
abbrechen.

#### Scenario: Langsamer Abgleich
- **WHEN** ein GitHub-Abgleich länger als fünf Minuten dauert
- **THEN** startet der nächste erst nach seinem Ende

#### Scenario: Ein Repo nicht lesbar
- **WHEN** ein einzelnes Repo beim Abgleich einen Fehler liefert
- **THEN** werden die übrigen Repos trotzdem abgeglichen, und der Stempel nennt den Teilfehler
