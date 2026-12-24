# Spec Delta

## MODIFIED Requirements

### Requirement: Login mit zwei Faktoren vor der Oberfläche
Jeder Aufruf von `https://renovate.krinke-it.cloud` außer `/webhook`, den Pfaden unter
`/outpost.goauthentik.io/`, dem Agenten-Endpunkt `/mcp` und den OAuth-Erkennungspfaden unter `/.well-known/` MUST
eine Anmeldung bei Authentik unter `https://login.krinke-it.cloud` verlangen. Passwort und zweiter Faktor MUST die
Plattform (Authentik) erzwingen; die Oberfläche selbst kennt keine Passwörter. Zugriff MUST nur Mitglieder der
Authentik-Gruppe `admin` erhalten. Den Agenten-Endpunkt schützt stattdessen das Agenten-Token.

#### Scenario: Aufruf ohne Sitzung
- **WHEN** jemand ohne Sitzung `https://renovate.krinke-it.cloud/` aufruft
- **THEN** wird er zur Anmeldeseite von Authentik umgeleitet und danach zurück zur ursprünglichen Seite

#### Scenario: Nur Passwort
- **WHEN** jemand das richtige Passwort eingibt, aber den zweiten Faktor nicht besteht
- **THEN** bleibt ihm die Oberfläche verschlossen

#### Scenario: Konto ohne Berechtigung
- **WHEN** sich ein Authentik-Konto ohne Mitgliedschaft in der Gruppe `admin` anmeldet
- **THEN** erhält es keinen Zugriff auf die Oberfläche

#### Scenario: Agent ruft den Endpunkt auf
- **WHEN** ein Agent `https://renovate.krinke-it.cloud/mcp` ohne Authentik-Sitzung aufruft
- **THEN** wird er nicht zur Anmeldeseite umgeleitet; ohne gültiges Token antwortet das Dashboard mit 401
