# platform-deployment Specification

## Purpose

Legt fest, wie die Renovate-Plattform betrieben wird: welche Dienste laufen, wie sie von außen
und intern erreichbar sind, woher ihre Konfigurationswerte kommen und wie der Stack aktuell bleibt.

## Requirements

### Requirement: Ein Stack mit allen Diensten
Die Plattform MUST als ein einziger Stack betrieben werden. Er enthält Renovate CE, Postgres, den
Authentik-Outpost und das Dashboard als geschützten Oberflächen-Dienst. Alle Dienste MUST nach einem
Neustart des Servers ohne Eingriff wieder starten, und jeder Dienst MUST einen Gesundheitszustand
melden.

#### Scenario: Neustart des Servers
- **WHEN** der Server neu startet
- **THEN** laufen alle vier Dienste danach wieder und melden sich als gesund

#### Scenario: Token fehlt
- **WHEN** `AUTHENTIK_OUTPOST_TOKEN` nicht gesetzt ist
- **THEN** startet der Outpost nicht, die Oberfläche bleibt gesperrt, und `/webhook` bleibt erreichbar

#### Scenario: Gesundheitszustand
- **WHEN** ein Dienst des Stacks läuft
- **THEN** meldet er einen Gesundheitszustand

### Requirement: Outpost mit Laufzeit-Token und eindeutigem Dienstnamen
Der Outpost MUST seinen Token als Laufzeit-Variable aus der Umgebung erhalten und im Stack unter
einem eindeutigen Dienstnamen laufen, der im geteilten Proxy-Netz nicht mit Diensten anderer Stacks
kollidiert.

#### Scenario: Token aus der Umgebung
- **WHEN** der Outpost startet
- **THEN** erhält er seinen Token als Laufzeit-Variable aus der Umgebung

#### Scenario: Dienstname im geteilten Proxy-Netz
- **WHEN** neben diesem Stack weitere Stacks im geteilten Proxy-Netz laufen
- **THEN** kollidiert der Dienstname des Outposts nicht mit Diensten anderer Stacks

### Requirement: Webhook öffentlich, aber geprüft
Der Pfad `https://renovate.krinke-it.cloud/webhook` MUST ohne Login direkt Renovate CE erreichen.
Renovate CE MUST nur Webhooks verarbeiten, die mit dem Webhook-Secret der GitHub App signiert
sind.

#### Scenario: Echter Webhook von GitHub
- **WHEN** GitHub nach einem Push einen signierten Webhook an `/webhook` sendet
- **THEN** nimmt Renovate CE ihn an, ohne dass ein Login verlangt wird

#### Scenario: Gefälschter Webhook
- **WHEN** jemand eine Anfrage ohne gültige Signatur an `/webhook` sendet
- **THEN** wird sie abgewiesen und löst keinen Lauf aus

### Requirement: Interne Dienste nicht öffentlich
Die Job-API von Renovate CE und Postgres MUST NOT von außerhalb des Stacks erreichbar sein, weder
über einen Hostnamen noch über einen veröffentlichten Port. Von außen MUST nur `/webhook` von
Renovate CE erreichbar sein.

#### Scenario: Zugriff auf die Job-API von außen
- **WHEN** jemand von außen einen API-Pfad von Renovate CE aufruft
  (etwa `https://renovate.krinke-it.cloud/api/...`)
- **THEN** erreicht die Anfrage Renovate CE nicht; sie endet am Login bzw. am geschützten Dienst

#### Scenario: Postgres-Port
- **WHEN** jemand von außen Port 5432 des Servers anspricht
- **THEN** antwortet kein Postgres dieses Stacks

### Requirement: Getrennte Datenbanken
Postgres MUST die Datenbanken `renovate_ce` und `dashboard` bereitstellen, jede mit eigener Rolle
und eigenem Passwort. Die Rolle einer Datenbank MUST NOT auf die andere Datenbank zugreifen
können. Das Dashboard MUST seine Tabellen in `dashboard` selbst per Migration anlegen.

#### Scenario: Erster Start
- **WHEN** der Stack zum ersten Mal mit leerem Datenbank-Volume startet
- **THEN** existieren beide Datenbanken mit ihren Rollen, Renovate CE legt seine Tabellen in
  `renovate_ce` an und das Dashboard seine in `dashboard`

#### Scenario: Zugriff über Kreuz
- **WHEN** sich die Rolle für `dashboard` mit der Datenbank `renovate_ce` verbinden will
- **THEN** wird die Verbindung abgelehnt

### Requirement: Renovate CE verarbeitet die Repos beider Owner
Renovate CE MUST sich als GitHub App anmelden. Es MUST alle Repos verarbeiten, in denen die App
installiert ist, sofern sie zu `Hiwamashi` oder `Krinke-IT-Consulting` gehören. Dabei MUST die
versionierte globale Konfiguration aus `renovate-ce/config.js` gelten. Der Cache für Werkzeuge
und Repos MUST einen Neustart überdauern.

#### Scenario: App-Installation in einem Repo
- **WHEN** die App in einem Repo mit `renovate.json` installiert wird
- **THEN** verarbeitet Renovate CE das Repo spätestens beim nächsten geplanten Lauf und legt das
  Dependency Dashboard an

#### Scenario: Neustart mit warmem Cache
- **WHEN** Renovate CE neu startet
- **THEN** sind zuvor installierte Werkzeugversionen weiterhin vorhanden

### Requirement: Herkunft aller Konfigurationswerte
Jeder Konfigurationswert des Stacks MUST in `.env.example` mit Namen, leerem Wert und
Herkunftskommentar stehen. Sein Wert MUST in `.env.production` stehen und in Coolify hinterlegt
sein. Selbst erzeugte Werte MUST zusätzlich im Secrets-Register beschrieben sein, mit Name,
Zweck und Neuerzeugung, aber ohne Wert. Kein Wert MUST in einer versionierten Datei, einem Image
oder einer Protokollausgabe erscheinen.

#### Scenario: Neu aufsetzen
- **WHEN** jemand den Stack anhand von `.env.example` und Secrets-Register neu aufsetzt
- **THEN** weiß er für jeden Namen, woher der Wert kommt und ob er zwingend ist

#### Scenario: Fehlender Pflichtwert
- **WHEN** ein Pflichtwert wie der Lizenzschlüssel fehlt
- **THEN** startet der betroffene Dienst nicht, und die Meldung nennt höchstens den Namen der
  Variable, nie einen Wert

### Requirement: Kein Deploy ohne Freigabe
Ein Deploy, Neustart oder Stopp des Stacks durch einen KI-Agenten MUST NOT ohne ausdrückliche
Freigabe des Betreibers erfolgen.

#### Scenario: Agent ist mit der Vorbereitung fertig
- **WHEN** ein Agent alle Dateien und Variablen vorbereitet hat
- **THEN** fragt er nach der Freigabe, bevor er ein Deploy auslöst

### Requirement: Dashboard nutzt die interne API von Renovate CE
Das Dashboard MUST Renovate CE ausschließlich über deren API im internen Netz des Stacks
ansprechen, authentifiziert mit dem Server-Secret. Renovate CE MUST dafür die Job-, System- und
Reporting-API bereitstellen. Das Dashboard MUST NOT Pfade dieser API nach außen durchreichen.

#### Scenario: Job-Historie lesen
- **WHEN** das Dashboard die Job-Historie eines Repos abfragt
- **THEN** antwortet Renovate CE über das interne Netz, ohne dass ein Router oder Port nach außen
  dafür existiert

#### Scenario: Aufruf ohne Secret
- **WHEN** ein Dienst im Stack die API von Renovate CE ohne Server-Secret aufruft
- **THEN** weist Renovate CE die Anfrage ab

### Requirement: Images gepinnt, von Renovate gepflegt, Outpost folgt dem Server
Alle Basis-Images des Stacks MUST auf eine konkrete Version gepinnt sein. Renovate MUST sie über die repo-eigene
Konfiguration aktuell halten. Das Image des Outposts MUST dieselbe Version wie der Authentik-Server haben; ein
Versionssprung des Outposts MUST erst nach dem Update des Servers übernommen werden.

#### Scenario: Neue Outpost-Version
- **WHEN** eine neue Version von `ghcr.io/goauthentik/proxy` erscheint
- **THEN** erstellt Renovate in diesem Repo einen PR, der die Version in der Compose-Datei anhebt, und der Betreiber
  mergt ihn erst, wenn der Authentik-Server dieselbe Version betreibt

### Requirement: Agenten-Endpunkt öffentlich, aber nur mit Token
Die Pfade `/mcp`, `/.well-known/oauth-protected-resource` und `/.well-known/oauth-authorization-server` (jeweils
auch mit angehängtem Pfad) MUST von außen ohne Authentik-Login direkt das Dashboard erreichen. Für sie MUST ein
Rate-Limit je Client-Adresse gelten. Alle anderen Pfade des Dashboards MUST hinter Authentik bleiben.

#### Scenario: Aufruf des Endpunkts von außen
- **WHEN** ein Agent von außen `https://renovate.krinke-it.cloud/mcp` aufruft
- **THEN** erreicht die Anfrage das Dashboard ohne Umleitung zu Authentik

#### Scenario: Zu viele Anfragen
- **WHEN** eine Adresse das Rate-Limit für `/mcp` überschreitet
- **THEN** antwortet Traefik mit 429, ohne die Anfrage an das Dashboard weiterzugeben

#### Scenario: Ähnlicher Pfad
- **WHEN** jemand ohne Sitzung `/mcp-test` oder `/mcpx` aufruft
- **THEN** gilt der Login wie für jeden anderen Pfad
