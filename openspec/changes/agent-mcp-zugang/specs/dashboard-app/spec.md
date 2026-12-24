# Spec Delta

## MODIFIED Requirements

### Requirement: Sitzung beim Authentik-Outpost prüfen
Das Dashboard MUST für jede Anfrage selbst beim Authentik-Outpost im internen Netz prüfen, ob die Sitzung gültig ist,
und MUST den Nutzer ausschließlich aus dessen Antwort ableiten. Eingehende `X-authentik-*`- und `Remote-*`-Header
MUST es ignorieren und entfernen. Ohne gültige Sitzung und bei jedem Fehler MUST es abweisen. Ausgenommen sind allein
der Healthcheck sowie der Agenten-Endpunkt `/mcp` und die OAuth-Erkennungspfade unter `/.well-known/`; dort gilt
statt der Sitzung die Token-Prüfung des Agentenzugangs, und eingehende Identitäts-Header werden ebenso entfernt. Die
Prüfung MUST NOT von Traefik-Labels abhängen.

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

#### Scenario: Agenten-Endpunkt ohne Sitzung
- **WHEN** ein Agent `/mcp` ohne Sitzung, aber mit gültigem Agenten-Token aufruft
- **THEN** fragt das Dashboard nicht beim Outpost nach und bearbeitet die Anfrage

#### Scenario: Agenten-Endpunkt mit gefälschtem Nutzer
- **WHEN** eine Anfrage an `/mcp` mit gültigem Token zusätzlich `X-authentik-username: admin` mitschickt
- **THEN** wird der Header entfernt, und als Auslöser gilt allein der Name des Tokens

#### Scenario: Andere Pfade bleiben geschützt
- **WHEN** jemand mit einem gültigen Agenten-Token, aber ohne Sitzung `/pull-requests` aufruft
- **THEN** antwortet das Dashboard mit 403; das Token gilt nur für `/mcp`
