# dashboard-app Specification

## Purpose

Betrieb der Anwendung „Krinke-IT - Update Zentrale“: Konfiguration, eigene Datenbank,
Vertrauensgrenze zum Login und Gesundheitszustand. Fachliche Ansichten, Abgleich und Aktionen bauen
darauf auf.

## Requirements

### Requirement: Konfiguration nur über ein Schema
Das Dashboard MUST alle Konfigurationswerte beim Start gegen ein Schema prüfen. Fehlt ein
Pflichtwert oder ist er ungültig, MUST der Start abbrechen. Die Meldung MUST den Namen der
Variablen nennen und MUST NOT ihren Wert enthalten. Der Build der Anwendung MUST ohne Laufzeit-Secrets
und ohne Datenbank gelingen.

#### Scenario: Fehlender Private Key
- **WHEN** das Dashboard ohne `MEND_RNV_GITHUB_APP_KEY` startet
- **THEN** bricht es mit einer Meldung ab, die `MEND_RNV_GITHUB_APP_KEY` nennt, und gibt keinen
  Wert aus

#### Scenario: Build ohne Secrets
- **WHEN** das Image nur mit Build-Variablen gebaut wird, ohne Secrets und ohne erreichbare
  Datenbank
- **THEN** gelingt der Build

### Requirement: Eigene Datenbank mit versionierten Migrationen
Das Dashboard MUST seine Daten ausschließlich in der Datenbank `dashboard` halten. Das Schema MUST
das Datenmodell aus PRD 4.3 abbilden: Tenant, PlatformConnection, Repository, PullRequest,
RenovateJob, Problem, RolloutAction und AuditLog. Es MUST über versionierte Migrationen entstehen,
die beim Start vor dem Bedienen von Anfragen laufen. Laufen zwei Starts gleichzeitig, MUST jede
Migration genau einmal angewendet werden. Die Datenbank `renovate_ce` MUST NOT direkt gelesen
werden.

#### Scenario: Erster Start mit leerer Datenbank
- **WHEN** das Dashboard zum ersten Mal gegen die leere Datenbank `dashboard` startet
- **THEN** legt es alle Tabellen an und bedient danach Anfragen

#### Scenario: Neustart ohne neue Migration
- **WHEN** das Dashboard neu startet und keine neue Migration vorliegt
- **THEN** bleiben Schema und Daten unverändert

### Requirement: Mandantenfähig vorbereitet
Jeder Datensatz mit Repo-Bezug MUST über PlatformConnection einem Tenant zugeordnet sein. Im MVP
MUST es genau einen Tenant geben, der beim ersten Start angelegt wird. Die Eingrenzung der Abfragen
und Aktionen nach Tenant ist nicht Teil des MVP: Sie kommt mit der Mandanten-Sicht (PRD 3.2). Bis
dahin MUST NOT ein zweiter Tenant angelegt werden, denn ohne Eingrenzung sähe er alle Repos.

#### Scenario: Erster Start
- **WHEN** das Dashboard zum ersten Mal startet
- **THEN** existiert genau ein Tenant „Krinke IT“

### Requirement: Gesundheitszustand
Das Dashboard MUST einen Healthcheck bereitstellen. Er meldet nur dann „gesund“, wenn die Datenbank
erreichbar ist und die Migrationen angewendet sind. Der Zustand der Fremdsysteme GitHub und
Renovate CE MUST NOT in den Healthcheck eingehen; ihn zeigt der Abgleich-Stempel.

#### Scenario: GitHub nicht erreichbar
- **WHEN** die GitHub-API nicht antwortet, die Datenbank aber erreichbar ist
- **THEN** meldet der Healthcheck „gesund“, und der Abgleich-Stempel zeigt den Fehler

### Requirement: Abgleich-Stempel
Jede Seite MUST anzeigen, wann die Daten aus GitHub und aus Renovate CE zuletzt erfolgreich
abgeglichen wurden. Schlug der letzte Versuch fehl, MUST der Stempel den Fehler mit Uhrzeit nennen,
und die zuletzt abgeglichenen Daten MUST sichtbar bleiben. Zeiten MUST relativ angezeigt werden,
absolut beim Überfahren, in der Zeitzone Europe/Berlin.

#### Scenario: Renovate CE nicht erreichbar
- **WHEN** der Abgleich mit Renovate CE seit zehn Minuten fehlschlägt
- **THEN** zeigt der Stempel „Renovate CE: Abgleich fehlgeschlagen“ mit Uhrzeit, und die Jobs von
  vorher bleiben sichtbar

### Requirement: Sitzung beim Authentik-Outpost prüfen
Das Dashboard MUST für jede Anfrage außerhalb der Ausnahmen selbst beim Authentik-Outpost im internen Netz prüfen, ob
die Sitzung gültig ist, und den Nutzer ausschließlich aus dessen Antwort ableiten. Eingehende `X-authentik-*`- und
`Remote-*`-Header MUST es entfernen. Ohne gültige Sitzung und bei jedem Fehler MUST es abweisen. Die Prüfung MUST NOT
von Traefik-Labels abhängen.


#### Scenario: Direkter Aufruf im geteilten Netz
- **WHEN** ein Container das Dashboard unter Umgehung von Traefik direkt aufruft und
  `X-authentik-username: admin` mitschickt, aber keine gültige Sitzung
- **THEN** antwortet das Dashboard mit 403 und zeigt keine Daten

#### Scenario: Outpost meldet keine Sitzung
- **WHEN** der Outpost die Prüfung mit 401 beantwortet
- **THEN** antwortet das Dashboard mit 403, auch wenn die Anfrage einen Nutzer-Header trägt

#### Scenario: Outpost nicht erreichbar
- **WHEN** der Outpost nicht antwortet oder das Zeitlimit überschritten wird
- **THEN** antwortet das Dashboard mit 403, auch auf Anfragen mit Sitzungs-Cookie

#### Scenario: Art der Prüfung
- **WHEN** das Dashboard eine Sitzung prüft
- **THEN** fragt es `GET /outpost.goauthentik.io/auth/nginx` mit dem Cookie der Anfrage und `X-Original-URL`, ohne
  `Authorization`-Header, und wertet nur Status 200 mit nicht leerem `X-authentik-username` als gültig

#### Scenario: Antwort ohne Nutzer
- **WHEN** der Outpost mit 200, aber ohne `X-authentik-username` antwortet
- **THEN** antwortet das Dashboard mit 403

#### Scenario: Angemeldeter Aufruf
- **WHEN** der angemeldete Betreiber `https://renovate.krinke-it.cloud/` aufruft
- **THEN** zeigt das Dashboard die Übersicht und im Kopf seinen Benutzernamen

#### Scenario: Ausnahmen von der Sitzungsprüfung
- **WHEN** der Healthcheck, der Agenten-Endpunkt `/mcp` oder ein OAuth-Erkennungspfad unter `/.well-known/` aufgerufen
  wird
- **THEN** fragt das Dashboard nicht beim Outpost nach; für `/mcp` gilt die Token-Prüfung des Agentenzugangs, und
  eingehende Identitäts-Header werden ebenso entfernt

#### Scenario: Agenten-Endpunkt ohne Sitzung
- **WHEN** ein Agent `/mcp` ohne Sitzung, aber mit gültigem Agenten-Token aufruft
- **THEN** fragt das Dashboard nicht beim Outpost nach und bearbeitet die Anfrage

#### Scenario: Agenten-Endpunkt mit gefälschtem Nutzer
- **WHEN** eine Anfrage an `/mcp` mit gültigem Token zusätzlich `X-authentik-username: admin` mitschickt
- **THEN** wird der Header entfernt, und als Auslöser gilt allein der Name des Tokens

#### Scenario: Andere Pfade bleiben geschützt
- **WHEN** jemand mit einem gültigen Agenten-Token, aber ohne Sitzung `/pull-requests` aufruft
- **THEN** antwortet das Dashboard mit 403; das Token gilt nur für `/mcp`
