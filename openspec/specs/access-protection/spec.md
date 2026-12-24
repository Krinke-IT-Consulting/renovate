# access-protection Specification

## Purpose

Schützt die Oberfläche der Renovate-Plattform: Nur der Betreiber kommt mit Passwort und zweitem
Faktor hinein, und der geschützte Dienst erfährt verlässlich, wer angemeldet ist.

## Requirements

### Requirement: Login mit zwei Faktoren vor der Oberfläche
Jeder Aufruf von `https://renovate.krinke-it.cloud` außerhalb der Ausnahmen MUST eine Anmeldung bei Authentik unter
`https://login.krinke-it.cloud` verlangen. Passwort und zweiter Faktor MUST Authentik erzwingen; die Oberfläche selbst
kennt keine Passwörter. Zugriff MUST nur Mitglieder der Authentik-Gruppe `admin` erhalten.


#### Scenario: Aufruf ohne Sitzung
- **WHEN** jemand ohne Sitzung `https://renovate.krinke-it.cloud/` aufruft
- **THEN** wird er zur Anmeldeseite von Authentik umgeleitet und danach zurück zur ursprünglichen Seite

#### Scenario: Nur Passwort
- **WHEN** jemand das richtige Passwort eingibt, aber den zweiten Faktor nicht besteht
- **THEN** bleibt ihm die Oberfläche verschlossen

#### Scenario: Konto ohne Berechtigung
- **WHEN** sich ein Authentik-Konto ohne Mitgliedschaft in der Gruppe `admin` anmeldet
- **THEN** erhält es keinen Zugriff auf die Oberfläche

#### Scenario: Ausnahmen vom Login
- **WHEN** `/webhook`, ein Pfad unter `/outpost.goauthentik.io/`, der Agenten-Endpunkt `/mcp` oder ein
  OAuth-Erkennungspfad unter `/.well-known/` aufgerufen wird
- **THEN** verlangt Traefik keine Anmeldung bei Authentik; `/mcp` schützt stattdessen das Agenten-Token

#### Scenario: Agent ruft den Endpunkt auf
- **WHEN** ein Agent `https://renovate.krinke-it.cloud/mcp` ohne Authentik-Sitzung aufruft
- **THEN** wird er nicht zur Anmeldeseite umgeleitet; ohne gültiges Token antwortet das Dashboard mit 401

### Requirement: Standardmäßig verweigern
Der Zugriff auf die Oberfläche MUST verweigert werden, den Authentik nicht ausdrücklich erlaubt. Erlaubt ist nur der
Zugriff von Mitgliedern der Gruppe `admin` über die Anwendung `renovate` für `renovate.krinke-it.cloud`.

#### Scenario: Unbekannter Hostname
- **WHEN** eine Anfrage für einen anderen Hostnamen an den Outpost dieses Stacks geht
- **THEN** wird sie nicht als Anmeldung für `renovate` behandelt und erhält keinen Zugriff

### Requirement: Identität an den geschützten Dienst
Nach erfolgreicher Anmeldung MUST der geschützte Dienst den angemeldeten Nutzer über die Header
`X-authentik-username`, `X-authentik-email`, `X-authentik-name` und `X-authentik-groups` erhalten. Von außen
mitgeschickte Header unter `X-authentik-*` oder `Remote-*` MUST NOT beim Dienst ankommen. Der geschützte Dienst
ist das Dashboard. Es MUST die Sitzung zusätzlich selbst beim Outpost prüfen. Anfragen ohne gültige Sitzung MUST es
abweisen, auch wenn sie diese Header tragen.

#### Scenario: Angemeldeter Aufruf
- **WHEN** der angemeldete Betreiber das Dashboard aufruft
- **THEN** zeigt es im Kopf den Benutzernamen aus `X-authentik-username`

#### Scenario: Gefälschter Header
- **WHEN** jemand mit gültiger Sitzung zusätzlich selbst `X-authentik-username: admin` mitschickt
- **THEN** sieht der Dienst nur den vom Outpost gesetzten Wert

#### Scenario: Umgehung des Routers
- **WHEN** ein Container das Dashboard unter Umgehung von Traefik direkt mit `X-authentik-username` aufruft
- **THEN** weist das Dashboard die Anfrage ab

### Requirement: Sitzung nach zwölf Stunden begrenzt
Eine Sitzung MUST nach 12 Stunden ablaufen. Ein Neustart des Outposts darf alle Sitzungen beenden; die Anmeldung bei
Authentik und das registrierte zweite Gerät liegen in der Plattform und MUST erhalten bleiben. Eine Grenze für
Inaktivität gilt nicht.

#### Scenario: Ablauf nach zwölf Stunden
- **WHEN** die Sitzung zwölf Stunden alt ist
- **THEN** verlangt der nächste Aufruf eine neue Anmeldung

### Requirement: Fail-closed bei Ausfall von Authentik
Ist Authentik oder der Outpost nicht erreichbar, MUST die Oberfläche gesperrt bleiben. Der Pfad `/webhook` MUST
davon unberührt erreichbar bleiben.

#### Scenario: Outpost nicht erreichbar
- **WHEN** der Outpost nicht antwortet
- **THEN** erhält ein Aufruf der Oberfläche keine Daten (Fehler der Middleware bzw. 403 vom Dashboard), auch mit
  Sitzungs-Cookie

#### Scenario: Webhook bei Ausfall
- **WHEN** Authentik ausgefallen ist und GitHub einen signierten Webhook an `/webhook` sendet
- **THEN** nimmt Renovate CE ihn an
