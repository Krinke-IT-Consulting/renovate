# Spec Delta

## ADDED Requirements

### Requirement: Sitzung beim Authentik-Outpost prüfen
Das Dashboard MUST für jede Anfrage selbst beim Authentik-Outpost im internen Netz prüfen, ob die Sitzung gültig ist,
und MUST den Nutzer ausschließlich aus dessen Antwort ableiten. Eingehende `X-authentik-*`- und `Remote-*`-Header
MUST es ignorieren und entfernen. Ohne gültige Sitzung und bei jedem Fehler MUST es abweisen. Ausgenommen ist allein
der Healthcheck. Die Prüfung MUST NOT von Traefik-Labels abhängen.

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

## REMOVED Requirements

### Requirement: Nur Anfragen mit gültiger Sitzung
**Reason**: Die Prüfung beschrieb Authelia (`Remote-User`, `/api/authz/forward-auth`). Sie läuft jetzt beim
Authentik-Outpost; der Inhalt der Anforderung (nur gültige Sitzungen, Nutzer allein aus der Antwort, fail-closed,
Ausnahme Healthcheck) bleibt in der Requirement „Sitzung beim Authentik-Outpost prüfen" erhalten.
**Migration**: Ersetzt durch „Sitzung beim Authentik-Outpost prüfen".
