# Proposal

## Why

Die Renovate-Plattform schützt ihre Oberfläche mit einer eigenen Authelia-Instanz (ein Konto, TOTP, eigene
Nutzerdatei auf einem Volume). Die Plattform kit-platform bietet inzwischen Authentik als zentrale Anmeldung
(`https://login.krinke-it.cloud`) und hat für Renovate Anwendung und Outpost bereits angelegt (Change 7 der
kit-platform, „Tools an Authentik anbinden"; Register `external-apps.yaml`, Slug `renovate`, Modus
`forward-auth`, Gruppe `admin`, Outpost `kit-ext-renovate`). Damit entfällt eine zweite Benutzerverwaltung samt
Nutzerskript, TOTP-Datenbank und drei Secrets; Anmeldung, MFA und Gruppen laufen an einer Stelle.

## What Changes

- **Stack:** Der Dienst `renovate-authelia` (samt `deploy/authelia/`, Volume `authelia-data`,
  `deploy/scripts/setup-authelia-user.sh`) entfällt. Neu: `renovate-authentik-outpost`
  (`ghcr.io/goauthentik/proxy:2026.11.0`, Token `AUTHENTIK_OUTPOST_TOKEN` aus Keeper) mit Router für
  `/outpost.goauthentik.io/`, und die Forward-Auth-Middleware `renovate-authentik` am Dashboard-Router.
  `/webhook` bleibt ohne Middleware erreichbar.
- **Dashboard:** Die Sitzungsprüfung (Vertrauensgrenze, Defense in depth) fragt statt Authelia den Outpost im
  internen Netz (`GET /outpost.goauthentik.io/auth/nginx`), liest den Nutzer allein aus `X-authentik-username`,
  entfernt eingehende `X-authentik-*`-, `Remote-*`- und `x-dashboard-user`-Header und bleibt fail-closed.
  Umgebungsvariable `AUTHELIA_INTERNAL_URL` wird zu `AUTHENTIK_OUTPOST_INTERNAL_URL`. Der Abmelden-Link zeigt auf
  `/outpost.goauthentik.io/sign_out`.
- **Konfiguration und Doku:** `.env.example`, Secrets-Register (Authelia-Werte als „entfällt"), Betriebsdoku mit
  Rollout-Runbook, Dashboard-Doku, `PROGRESS.md`.
- **Specs:** `access-protection` (Login bei Authentik, kein eigenes Konto, keine TOTP-Einrichtung hier, Identität
  über `X-authentik-*`, Fail-closed), `dashboard-app` (Sitzungsprüfung beim Outpost), `platform-deployment`
  (Stack mit Outpost, Outpost-Version).

## Capabilities

### Modified Capabilities

- `access-protection`: Anmeldung bei Authentik statt Authelia; Konto und MFA liegen in der Plattform.
- `dashboard-app`: Sitzungsprüfung beim Authentik-Outpost.
- `platform-deployment`: Dienst Outpost statt Authelia; Outpost-Version folgt dem Authentik-Server.

## Impact

- Rollout erfordert Handarbeit des Betreibers in dieser Reihenfolge: Token in Coolify setzen, mergen, deployen,
  prüfen, dann Authelia-Reste (Volume, Variablen, DNS `renovate-auth.krinke-it.cloud`) aufräumen. Kein Deploy
  durch einen Agenten ohne Freigabe.
- Verhaltensänderung: Die Sitzung endet nach 12 Stunden; die Grenze von einer Stunde Inaktivität (Authelia) entfällt.
- Gespeicherte Nutzernamen in `rollout_action.triggered_by` und `audit_log.actor` bleiben unverändert lesbar; es gibt
  keine Migration.
- Nicht Teil dieses Changes: die Authentik-Seite (Anwendung, Provider, Outpost, Token in Keeper) liegt in der
  kit-platform und ist fertig.
