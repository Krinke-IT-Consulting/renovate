# Spec Delta

## ADDED Requirements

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
