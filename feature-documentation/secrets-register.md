# Secrets-Register

Selbst erzeugte Werte der Renovate-Plattform. Dieses Register nennt nur Namen, nie Werte.
Die fünf selbst erzeugten Werte der Haupttabelle werden mit `openssl rand -hex 32` erzeugt. Sie stehen in
`.env.production` (nicht versioniert) und in der Coolify-Ressource (Variablen der Compose-Ressource). Beim
Neuerzeugen: Wert in `.env.production` ersetzen, in Coolify nachziehen, Redeploy nach Freigabe.
Der Token des Authentik-Outposts stammt von der Infrastruktur (Eintrag unten). Die drei Authelia-Werte sind mit
dem Change `authentik-login` entfallen (letzter Abschnitt).

Neuerzeugen (Muster, Wert erscheint nicht auf dem Bildschirm):

    printf 'NAME=%s\n' "$(openssl rand -hex 32)"   # nur in die passende Datei umleiten, nie ausgeben

Von Menschen gelieferte Werte (`MEND_RNV_LICENSE_KEY`, `MEND_RNV_GITHUB_APP_ID`,
`MEND_RNV_GITHUB_APP_KEY`, optional `SCW_REGISTRY_SECRET_KEY` und `GHCR_READ_TOKEN`) gehören nicht hierher; ihre Herkunft
steht in `.env.example`.

Eintrag für den Token des Authentik-Outposts (nur Name, kein Wert; Change `authentik-login`):

| Name | Herkunft | Zweck | Ablage im Betrieb | Neuerzeugung und Folgen |
|---|---|---|---|---|
| `AUTHENTIK_OUTPOST_TOKEN` | Infrastruktur (Authentik erzeugt ihn beim Anlegen des Outposts `kit-ext-renovate`; Ablage in Keeper, Record `platform/authentik-outpost-ext-renovate`, Feld `password`, durch `scripts/outpost-token.sh --app renovate` in kit-platform) | Anmeldung des Outposts `renovate-authentik-outpost` bei Authentik | Coolify-Variable (nur Laufzeit), Dienst `renovate-authentik-outpost`; `.env.production` | Nicht hier erzeugbar. Neu: in kit-platform den Keeper-Record löschen und das Skript erneut ausführen (Anleitung: `external-apps.md`, Abschnitt Outpost-Token), Wert aus Keeper in `.env.production` und Coolify ersetzen, `renovate-authentik-outpost` neu starten. Solange der Token fehlt oder ungültig ist, ist die Oberfläche gesperrt (403), `/webhook` bleibt erreichbar. |

Eintrag für den optionalen Lese-Token der GitHub Container Registry (nur Name, kein Wert):

| Name | Herkunft | Zweck | Ablage im Betrieb | Neuerzeugung und Folgen |
|---|---|---|---|---|
| `GHCR_READ_TOKEN` | Mensch (Keeper, Record `platform/ghcr-reader` in kit-platform) | Lesen privater Images unter `ghcr.io/krinke-it-consulting` für Digest-Updates; GitHub-Token nur mit `read:packages` | Coolify-Variable (nur Laufzeit), Dienst `renovate-ce`; `.env.production` | In GitHub neuen Token mit `read:packages` ausstellen, in Keeper ablegen, in `.env.production` und Coolify ersetzen, `renovate-ce` neu starten. Ohne Token liest Renovate nur öffentliche GHCR-Images. |

| Name | Herkunft | Zweck | Ablage im Betrieb | Neuerzeugung und Folgen |
|---|---|---|---|---|
| `MEND_RNV_WEBHOOK_SECRET` | selbst erzeugt | Signatur der GitHub-Webhooks an `/webhook` | Coolify-Variable, Dienst `renovate-ce` | Neu erzeugen und gleichzeitig im Feld „Webhook secret" der GitHub App ändern, sonst lehnt CE alle Webhooks ab. Redeploy von `renovate-ce`. |
| `MEND_RNV_API_SERVER_SECRET` | selbst erzeugt | Zugriff auf die interne Job-API von CE | Coolify-Variable, Dienste `renovate-ce` und `renovate-dashboard` | Neu erzeugen, Redeploy des ganzen Stacks: CE und Dashboard brauchen denselben Wert. |
| `POSTGRES_PASSWORD` | selbst erzeugt | Superuser von Postgres, nur Wartung | Coolify-Variable, Dienst `postgres` | Wirkt nur bei leerem Volume. Im Betrieb per `ALTER ROLE postgres PASSWORD ...` ändern, dann Variable anpassen. |
| `RENOVATE_CE_DB_PASSWORD` | selbst erzeugt | Rolle `renovate_ce` (Datenbank `renovate_ce`) | Coolify-Variable, Dienste `postgres` und `renovate-ce` | Im Betrieb per `ALTER ROLE renovate_ce PASSWORD ...`, danach Variable ändern und `renovate-ce` neu starten. Das Init-Skript läuft nur bei leerem Volume. |
| `DASHBOARD_DB_PASSWORD` | selbst erzeugt | Rolle `dashboard` (Datenbank `dashboard`) | Coolify-Variable, Dienste `postgres` und `renovate-dashboard` (Compose setzt daraus `DATABASE_URL`) | Wie oben mit `ALTER ROLE dashboard PASSWORD ...`, danach `renovate-dashboard` neu starten. |

## Entfallen: Authelia (Change `authentik-login`)

Die Authelia-Instanz des Stacks ist abgelöst (Anmeldung über Authentik). Die drei Werte werden nicht mehr
gelesen. Aufräumen nur durch den Betreiber, nach erfolgreichem Rollout (Runbook in `betrieb-coolify.md`,
Abschnitt 10): Variable in Coolify und Zeile in `.env.production` löschen, Volume `authelia-data` auf dem Server
entfernen.

| Name | Status | Früherer Zweck |
|---|---|---|
| `AUTHELIA_SESSION_SECRET` | entfällt | Signierte Sitzungen von Authelia |
| `AUTHELIA_STORAGE_ENCRYPTION_KEY` | entfällt | Verschlüsselte SQLite von Authelia (TOTP-Geheimnisse); mit dem Volume `authelia-data` hinfällig |
| `AUTHELIA_IDENTITY_VALIDATION_RESET_PASSWORD_JWT_SECRET` | entfällt | JWT-Secret des deaktivierten Passwort-Resets von Authelia |
