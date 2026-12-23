# Tasks

## 1. Quelltext-Befund

- [x] 1.1 Endpunkt und Header für die interne Sitzungsprüfung aus dem Quelltext von Authentik 2026.11.0 belegen
  (`gh api`, Tag `version/2026.11.0`) und in `design.md`, Entscheidung 3, mit Datei und Zeile festhalten.
  Fertig, wenn Endpunkt, Eingabe-Header, Antwort-Header und Status ohne Sitzung belegt sind.

## 2. Dashboard

- [x] 2.1 `src/lib/session-check.ts`: Aufruf von `/outpost.goauthentik.io/auth/nginx` mit Cookie und `X-Original-URL`
  (kein `Authorization`); Nutzer aus `X-authentik-username`, `-name`, `-email`; `isStrippedHeader` für `x-authentik-*`,
  `remote-*` und `x-dashboard-user`.
- [x] 2.2 `src/proxy.ts` und `src/env.ts`: `AUTHENTIK_OUTPOST_INTERNAL_URL` statt `AUTHELIA_INTERNAL_URL`; Header
  entfernen über `isStrippedHeader`.
- [x] 2.3 Tests (`vitest`, `--maxWorkers=2`): gültige Sitzung, 401, 500, Zeitlimit (inkl. echtem Abbruch), Netzfehler,
  gefälschte Header (eingehend und in der Antwort), kein `Authorization`, 200 ohne Nutzer, Cache, `/api/health`.
- [x] 2.4 `LOGOUT_URL` auf `/outpost.goauthentik.io/sign_out`; Kommentare zu gespeicherten Nutzernamen auf Authentik.
- [x] 2.5 E2E-Ersatz: `e2e/fake-outpost.mjs` statt `fake-authelia.mjs`, Playwright-Konfiguration angepasst.

## 3. Stack

- [x] 3.1 `deploy/docker-compose.yaml`: Dienst `renovate-authentik-outpost` (Image, Umgebung, Router, Netze), Middleware
  `renovate-authentik` am Dashboard, `depends_on`, `AUTHENTIK_OUTPOST_INTERNAL_URL`; Dienst `renovate-authelia` und
  Volume `authelia-data` entfernt. Webhook-Router unverändert. Fertig, wenn `docker compose config` mit
  Platzhaltern fehlerfrei läuft.
- [x] 3.2 `deploy/authelia/` und `deploy/scripts/setup-authelia-user.sh` gelöscht.
- [x] 3.3 `.env.example`: `AUTHENTIK_OUTPOST_TOKEN` und `AUTHENTIK_OUTPOST_INTERNAL_URL` neu, `AUTHELIA_*` entfernt.

## 4. Dokumentation

- [x] 4.1 `feature-documentation/betrieb-coolify.md` (Dienste, Routing, Sitzungsprüfung, Rotation, Grenzen, Runbook
  Abschnitt 10), `secrets-register.md` (Token neu, Authelia-Werte „entfällt"), `feature-documentation/dashboard/*`.
- [x] 4.2 `PROGRESS.md`, `PRODUCT.md`, `openspec/config.yaml`, `.claude/agents/coolify-deploy-expert.md`.

## 5. Rollout (Betreiber, nur mit ausdrücklicher Freigabe)

- [x] 5.1 `AUTHENTIK_OUTPOST_TOKEN` aus Keeper (Record `platform/authentik-outpost-ext-renovate`, Feld `password`) als
  Laufzeit-Variable in Coolify setzen und in `.env.production` führen; in `dashboard/.env.local`
  `AUTHELIA_INTERNAL_URL` durch `AUTHENTIK_OUTPOST_INTERNAL_URL` ersetzen.
- [x] 5.2 PR mergen, deployen (Freigabe), prüfen (`betrieb-coolify.md`, Abschnitt 10): Login über
  `login.krinke-it.cloud` mit MFA, `/webhook` ohne Login erreichbar (POST ohne Signatur: 401 von CE), Dashboard zeigt
  den Nutzer, Direktaufruf mit gefälschtem Header: 403.
- [x] 5.3 Aufräumen nach erfolgreicher Prüfung: Coolify-Variablen `AUTHELIA_*` löschen, Zeilen in `.env.production`
  entfernen, Volume `authelia-data` auf `gentle-goose` entfernen.
- [x] 5.4 DNS: A-Record `renovate-auth.krinke-it.cloud` löschen (manuell; nichts wird automatisch gelöscht).
- [x] 5.5 Change archivieren (`/opsx:archive`), wenn der Rollout abgeschlossen ist.
