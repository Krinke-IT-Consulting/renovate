# Spec Delta

## MODIFIED Requirements

### Requirement: Login mit zwei Faktoren vor der Oberfläche
Jeder Aufruf von `https://renovate.krinke-it.cloud` außer `/webhook` und den Pfaden unter
`/outpost.goauthentik.io/` MUST eine Anmeldung bei Authentik unter `https://login.krinke-it.cloud` verlangen.
Passwort und zweiter Faktor MUST die Plattform (Authentik) erzwingen; die Oberfläche selbst kennt keine Passwörter.
Zugriff MUST nur Mitglieder der Authentik-Gruppe `admin` erhalten.

#### Scenario: Aufruf ohne Sitzung
- **WHEN** jemand ohne Sitzung `https://renovate.krinke-it.cloud/` aufruft
- **THEN** wird er zur Anmeldeseite von Authentik umgeleitet und danach zurück zur ursprünglichen Seite

#### Scenario: Nur Passwort
- **WHEN** jemand das richtige Passwort eingibt, aber den zweiten Faktor nicht besteht
- **THEN** bleibt ihm die Oberfläche verschlossen

#### Scenario: Konto ohne Berechtigung
- **WHEN** sich ein Authentik-Konto ohne Mitgliedschaft in der Gruppe `admin` anmeldet
- **THEN** erhält es keinen Zugriff auf die Oberfläche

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

## ADDED Requirements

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

## REMOVED Requirements

### Requirement: Sitzung begrenzt
**Reason**: Die Vorgabe (12 Stunden und eine Stunde Inaktivität) beschrieb Authelia. Authentik begrenzt die Sitzung
nur über die Laufzeit des Providers (12 Stunden); die Inaktivitätsgrenze entfällt bewusst (design.md, Entscheidung 7).
**Migration**: Ersetzt durch die Requirement „Sitzung nach zwölf Stunden begrenzt".

### Requirement: Genau ein Nutzer, nicht im Repo
**Reason**: Konten verwaltet Authentik in der Plattform; die Renovate-Plattform betreibt keine eigene
Benutzerverwaltung, Nutzerdatei und kein Einrichtungsskript mehr.
**Migration**: Das Konto des Betreibers liegt in Authentik (Gruppe `admin`). Das Authelia-Volume `authelia-data`
wird nach erfolgreichem Rollout entfernt (Task 5.3).

### Requirement: TOTP-Einrichtung ohne Mailserver
**Reason**: Zweiter Faktor und dessen Einrichtung liegen in Authentik; es gibt keine Authelia mit Notification-Datei
mehr.
**Migration**: Das TOTP-Gerät wird bei Authentik geführt (Plattform); die alte TOTP-Registrierung in Authelia
entfällt mit dem Volume.
