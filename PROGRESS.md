# Fortschritt

Stand: 2026-12-04

## Umgesetzt

- Anforderungen: `PRD.md`, Kostenschätzung `COST-ESTIMATE.md`
- Projektregeln: `CLAUDE.md` (Gateway-Label, Geheimnisse, Dokumentation, Graphify, OpenSpec, Impeccable, Subagents), `.claude/settings.json` mit Label-Hook
- OpenSpec initialisiert (`openspec/`, Kontext in `openspec/config.yaml`)
- Projekt-Agents unter `.claude/agents/`: renovate-config-expert, github-app-integration, coolify-deploy-expert, drizzle-migrations
- Produktbeschreibung `PRODUCT.md` (Impeccable)
- Entwurf der Übersicht bestätigt: `feature-documentation/uebersicht-entwurf.md`
- Renovate-Konfiguration (OpenSpec-Change `renovate-konfiguration`, Gruppen 1–4 und 6): Shared Preset `default.json`, `renovate-ce/config.js`, `renovate.json`, `templates/renovate.json`, Validierungs-Workflow — Doku: `feature-documentation/renovate-konfiguration.md`
- Betriebs-Stack (Change `compose-stack`, archiviert; Specs `platform-deployment` und `access-protection`): Renovate CE, Postgres, Authelia (2FA) und Platzhalter laufen auf Coolify (`gentle-goose`), `renovate.krinke-it.cloud` hinter Login, Webhook unter `/webhook`; GitHub App „Krinke IT Renovate“ installiert für `Krinke-IT-Consulting/renovate` — Doku: `feature-documentation/betrieb-coolify.md`, `feature-documentation/secrets-register.md`

- Build-Check (Change `build-check`, archiviert; Spec `build-check`): Reusable Workflow `.github/workflows/build-check.yml`, Aufruf-Vorlage `templates/build-check-caller.yml`, Selbsttest mit 11 Beispielen; Release `v1.1.0` (`v1` zeigt darauf) mit Erkennung des Docker-Build-Kontexts; Pilot `Hiwamashi/smoking-tracker` grün — Doku: `feature-documentation/build-check.md`
- Dashboard Phase 6 „Ansichten“ (Tasks 6.1 bis 6.7, PR #15, deployt am 2026-10-20 und vom Betreiber gesichtet): Seiten `/` (Lagebericht), `/repos`, `/repos/[owner]/[name]`, `/pull-requests`, `/jobs`, `/probleme`; Fixtures und Playwright-Smoke — Doku: `feature-documentation/dashboard/ansichten.md`, `lagebericht.md`, `bausteine.md`, `tests-und-fixtures.md`
- Dashboard Phase 8 „Abschluss“, Task 8.1 (`/impeccable audit`): Audit 15/20, Befunde behoben, PR #21 gemergt — Doku: `feature-documentation/dashboard/bausteine.md` (Abschnitt „Audit-Korrekturen“)
- Dashboard Phase 7 „Aktionen“ (Tasks 7.1 bis 7.6, PR #17 und Fix #18, deployt am 2026-10-21): Bestätigungsdialog, Server Actions und AuditLog; Läufe für ein Repo und alle; Onboarding- und Build-Check-PRs über die Git-Data-API mit Idempotenz und Aufräumen; Markierung „eigene CI“; automatisches Onboarding je Owner. Abnahme 7.6: Lauf für `Krinke-IT-Consulting/renovate` aus dem Dashboard gestartet, in AuditLog und Job-Liste sichtbar. Dabei behoben: laufende Jobs der CE-Historie galten als fehlgeschlagen. Task 7.7: erster echter Onboarding-PR `Hiwamashi/lector#1` am 2026-10-21 aus dem Dashboard angelegt und gemergt; der Build-Check lief (Docker und Compose grün, Python rot durch einen eigenen Testfehler in lector) — Doku: `feature-documentation/dashboard/aktionen.md`, `rollout.md`
- OpenSpec-Change `dashboard` archiviert am 2026-10-22 (`openspec/changes/archive/2026-10-22-dashboard/`; neue Specs `dashboard-app`, `dashboard-sync`, `dashboard-views`, `dashboard-actions`, geändert `platform-deployment`, `access-protection`)
- Dashboard Phase 8 „Abschluss“ (Tasks 8.2 bis 8.4): `DESIGN.md` (PR #22, vom Betreiber gesichtet), Feature-Doku `feature-documentation/dashboard/README.md`, `betrieb.md`, `datenmodell.md`, `abgleich.md` (PR #23), Abschluss-Review mit Sicherheitsblick, Befunde behoben (PR #24); Spec `dashboard-app`: Tenant-Eingrenzung kommt mit der Mandanten-Sicht
- Change `dashboard-pr-merge` (archiviert am 2026-10-22, PR #28, deployt): Renovate-PRs im Dashboard mergen — Einzel-Merge in PR-Liste, Repo-Detail und Lagebericht, Sammel-Merge grüner Patch-/Minor-PRs, Live-Prüfung, Merge-Methode wie im Repo erlaubt; erster echter Merge `Hiwamashi/lector#2` aus dem Dashboard — Doku: `feature-documentation/dashboard/merge.md`
- Fix Preset: `constraints.npm: "^11"`, weil npm 12 in Renovate CE die Dashboard-Lockfile nicht aktualisieren konnte (`EALLOWREMOTE` bei `@tailwindcss/oxide-wasm32-wasi`) und die Renovate-PRs #12/#13 deshalb rot waren — Doku: `feature-documentation/renovate-konfiguration.md`, Abschnitt 9
- Change `renovate-konfiguration` archiviert am 2026-10-23 (`openspec/changes/archive/2026-10-23-renovate-konfiguration/`; neue Specs `renovate-preset`, `renovate-engine-config`): 5.2 Sicherheits-PRs ohne Limit für gleichzeitig offene PRs (PR #31), 5.1 über den Quelltext belegt — Doku: `feature-documentation/renovate-konfiguration.md`
- Renovate CE 15.11.0 (CLI 44.188.2) und Postgres 17.12 deployt am 2026-11-16 (PR #35). Validator-Version im Workflow `validate-renovate.yml` an die CE-gebündelte CLI gekoppelt und von Renovate-Updates ausgenommen, weil Validator 44.247.1 die Preset-Schreibweise `dependencyDashboard: { enabled: true }` erzwingt, die CE 15.11 noch ablehnt — Doku: `feature-documentation/renovate-konfiguration.md`, Abschnitt 6
- Offene Renovate-PRs in Fremd-Repos abgearbeitet (2026-11-17): `lector#7` gemergt (Python-3.15-Image; Ursache waren fehlende cp315-Wheels, Lockfile angehoben, nicht `libxml2-dev`); `app-remarkable-vaultsync#1` gemergt (Server-Tests im Build-Check über `server/scripts/ci-test-env.sh` gegen `compose.dev.yaml`, SeaweedFS-Volumes auf 64 MB begrenzt, sonst Runner-Platte voll); `app-breeze` hat eigene CI (`renovate-complete`, `render-check`), #3 und #5 gemergt und deployt, dazu #6: borgmatic-Build brach am entfernten apk-Release `postgresql16-client=16.15-r0`, jetzt `~16.16` mit Renovate-Regex-Manager (Repology)

- Renovate CE 15.13.0 (CLI 44.262.1) mit PR #43, deployt am 2026-12-04 (Coolify-Deploy per MCP, Stack healthy; ein Lauf der alten CE 15.11 mit dem neuen Preset lief ohne Konfigurationsfehler): Validator `RENOVATE_VERSION` auf 44.262.1 nachgezogen, Preset `dependencyDashboard` auf die Objekt-Schreibweise `{ "enabled": true }` umgestellt (verlangt der Validator ab 44.247; die CE-CLI akzeptiert sie jetzt) — Doku: `feature-documentation/renovate-konfiguration.md`, Abschnitt 6
- Zweite bedingte Host-Regel in `renovate-ce/config.js` für `ghcr.io` (Variable `GHCR_READ_TOKEN`, GitHub-Token nur mit `read:packages`): private Images unter `ghcr.io/krinke-it-consulting` für Digest-Updates, Test `tests/engine-config/host-rules.test.js` im Workflow `validate-renovate.yml`. Offen: Token aus Keeper in Coolify setzen und `renovate-ce` redeployen — Doku: `feature-documentation/renovate-konfiguration.md`, Abschnitt 4, `betrieb-coolify.md`

## In Arbeit

- Kein offener Change

## Ausstehend

- GitHub App für weitere Repos installieren (über das Dashboard-Onboarding oder von Hand), Build-Check-Aufruf in weitere Repos ausrollen
- npm 12 (geparkt, 2026-10-23): Constraint `npm: "^11"` im Preset aufheben, sobald npm den Fehler npm/cli#9800 behebt (PR #9819) und eine Node-Version npm 12 mitliefert; dann Change für die `allowScripts`-Freigabeliste beim Onboarding — Auslöser und Befund: `feature-documentation/build-check.md` Abschnitt 11, `renovate-konfiguration.md` Abschnitt 9
- Renovate CE 16.0 (noch nicht erschienen, Stand 2026-12-04; CLI v45 seit 2026-11-26): beim Major-Update `RENOVATE_VERSION` im selben PR auf die gebündelte v45-CLI heben; prüfen, ob `ignorePaths` und `matchFileNames` in `renovate.json` (u. a. die Validator-Ausnahme) nach dem `minimatch`/`glob`-Upgrade noch greifen; lokale Validator-Befehle brauchen dann Node ≥ 24.22.3. `onboardingConfig` (neu mit `config:recommended`) betrifft uns nicht, Onboarding läuft über `templates/renovate.json`. Quelle: Release Notes Renovate 45.0.0
- `app-breeze#4` (Breeze 0.127 → 0.128): übernimmt der Breeze-Agent im Repo selbst (Checkliste im PR, Sicherung vorab). Dort ebenfalls offen: `redis-exporter` startet mit `sh -ec`-Wrapper, das Image hat keine Shell; Exporter läuft vermutlich ohne Redis-Passwort (Vorschlag `REDIS_PASSWORD_FILE`)
- Graphify einrichten, sobald es Code gibt
