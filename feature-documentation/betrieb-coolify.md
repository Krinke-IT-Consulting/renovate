# Betrieb auf Coolify (Compose-Stack)

Status: Der Stack läuft seit dem ersten Deploy (Change `compose-stack`). Der Change `dashboard` hat den
Platzhalter durch das Dashboard (`renovate-dashboard`) ersetzt. Der Change `authentik-login` (Stand im Repo,
Rollout steht aus, siehe Abschnitt 10) ersetzt die eigene Authelia-Instanz durch einen Authentik-Outpost im Stack;
die Anmeldung übernimmt Authentik (`https://login.krinke-it.cloud`, Plattform kit-platform). Das Deploy und die
Prüfungen danach brauchen eine ausdrückliche Freigabe des Betreibers. Quelle der Anforderungen:
`openspec/changes/archive/2026-10-14-compose-stack/` (Grundstack) und `openspec/changes/authentik-login/`
(`proposal.md`, `design.md`, `tasks.md`, `specs/`).

Dieses Dokument beschreibt, was die Dateien im Repo tatsächlich enthalten. Wenn eine Datei und dieser
Text voneinander abweichen, gilt die Datei. Werte (Secrets, Passwörter, Lizenzschlüssel, PEM-Schlüssel)
stehen in keinem Dokument dieses Repos; sie leben in `.env.production` und in Coolify.

## 1. Überblick

Der Stack besteht aus vier Diensten (`postgres`, `renovate-ce`, `renovate-authentik-outpost`, `renovate-dashboard`) in einer Datei, `deploy/docker-compose.yaml`. Coolify liest diese Datei
(Compose-Ressource, Base Directory `/deploy`, Compose-Datei `/docker-compose.yaml`). Dienste mit `build:` baut
Coolify beim Deploy aus den Kontexten unter `deploy/` und `renovate-ce/`. Pflicht-Secrets prüft der
Containerstart (bei `renovate-ce` das Skript `renovate-ce/check-env.sh`), nicht die Compose-Datei:
Coolify führt den Build nur mit Build-Variablen aus, und die Secrets sind bewusst nur zur Laufzeit
gesetzt. Fehlt einer, startet der Dienst nicht, und das Log nennt nur den Namen.

| Dienst | Image / Basis | Volume | Netze | Healthcheck |
|---|---|---|---|---|
| `postgres` | `postgres:17.11`, gebaut aus `deploy/postgres/Dockerfile` (Init-Skript kopiert) | `postgres-data` → `/var/lib/postgresql/data` | nur `default` | `pg_isready -U postgres -d postgres` |
| `renovate-ce` | `ghcr.io/mend/renovate-ce:15.7.0`, gebaut aus `renovate-ce/Dockerfile` (`config.js` eingebacken) | `renovate-cache` → `/tmp/renovate` | nur `default` | `curl -fsS http://localhost:8080/health` |
| `renovate-authentik-outpost` | `ghcr.io/goauthentik/proxy:2026.11.0` (Version des Authentik-Servers), Port 9000 | keines | `default` und `coolify` | im Image: `/authentik healthcheck proxy` |
| `renovate-dashboard` | Next.js-Dashboard (Node-Alpine), gebaut aus `dashboard/Dockerfile`, Port 3000, `mem_limit: 512m`, Start `node migrate.js && exec node server.js` | keines | `default` und `coolify` | `node -e fetch(...)` auf `http://127.0.0.1:3000/api/health` (DB erreichbar, Migrationen angewendet) |

Alle Dienste haben `restart: unless-stopped`. Kein Dienst veröffentlicht `ports:`. Die Volumes
`postgres-data` und `renovate-cache` sind Named Volumes der Compose-Datei. Das frühere Volume `authelia-data` entfällt (Aufräumen: Abschnitt 10).

**Netze:**

- `default` ist das Netz des Stacks. Alle vier Dienste hängen darin und finden sich über ihren
  Dienstnamen (`postgres`, `renovate-ce`, …).
- `coolify` ist das externe Proxy-Netz des Servers (`networks.coolify.external: true`). Die Datei
  trägt den Eintrag `networks: coolify` an einzelnen Diensten, **Coolify ignoriert ihn aber**: Alle Dienste
  hängen laut Befund aus dem Deploy vom 2026-10-15 nur im Projektnetz des Stacks, das sie allein mit
  `coolify-proxy` (Traefik) teilen. Darauf darf sich nichts verlassen; die Vertrauensgrenze des
  Dashboards hängt deshalb nicht an der Netzzuordnung (siehe Sitzungsprüfung in Abschnitt 3).
- Der Präfix `renovate-` steht, weil Compose Dienstnamen als Alias im geteilten Netz `coolify`
  einträgt. Andere Stacks auf dem Server betreiben ebenfalls einen Authentik-Outpost (und vaultsync bis zu ihrer
  Ablösung eine eigene Authelia). Mit dem Präfix kollidieren die Aliase nicht; ein gleicher Name würde die
  Forward-Auth-Aufrufe reihum an den falschen Outpost schicken. Die Middleware-Namen tragen aus demselben
  Grund den Präfix (`renovate-authentik@docker`), weil Traefik Middleware-Namen global führt.

**Speichergrenze:** `renovate-ce` hat `mem_limit: 3g`. Der Server hat 7,7 GB RAM und keinen Swap und
trägt zusätzlich vaultsync. Ohne Grenze könnte ein speicherhungriger Lauf (etwa ein Lockfile-Update)
den ganzen Host an den OOM-Killer bringen. Das Dashboard hat `mem_limit: 512m`. Postgres und der Outpost haben keine Grenze.

**Abhängigkeit:** `renovate-ce` und `renovate-dashboard` warten per `depends_on` mit
`condition: service_healthy` auf `postgres`, das Dashboard zusätzlich auf `renovate-authentik-outpost` (nur `service_started`: Ist Authentik nicht erreichbar, weist das Dashboard Anfragen ohnehin mit 403 ab, ein Start-Zyklus wegen eines Authentik-Ausfalls brächte nichts). Das Dashboard legt seine Tabellen beim Start selbst an
(`migrate.js`, unter Advisory Lock) und spricht CE nur über `http://renovate-ce:8080` im Stack-Netz an.

## 2. Server

| Merkmal | Wert (Stand 2026-10-13) |
|---|---|
| Name in Coolify | `gentle-goose` |
| IP | 2.28.133.29 |
| CPU | 4 vCPU |
| RAM | 7,7 GB gesamt, 6,4 GB verfügbar |
| Swap | keiner |
| Platte | 75 GB, davon 65 GB frei |
| Coolify | 4.4.6 (laut `design.md`) |
| Weitere Dienste | vaultsync mit eigener Authelia (eigene Domain, eigenes Cookie, eigene Middleware) |

Die Kennzahlen stammen aus Task 1.1 in `tasks.md`. Die Schwelle dort war mindestens 4 GB RAM und 20 GB
Platz frei.

## 3. Routing

Alle Hostnamen zeigen auf 2.28.133.29. Die Zuordnung steht in `deploy/docker-compose.yaml` (Kommentarkopf und
Labels). Es gibt nur noch den Hostnamen `renovate.krinke-it.cloud`; `renovate-auth.krinke-it.cloud` (Portal der
früheren Authelia) wird nicht mehr gebraucht (DNS-Eintrag aufräumen: Abschnitt 10).

| Host / Pfad | Dienst | Login | Wie geroutet |
|---|---|---|---|
| `https://renovate.krinke-it.cloud/webhook` (exakt, Port 8080) | `renovate-ce` | nein (Signatur mit Webhook-Secret) | Eigene Labels: Router `renovate-webhook`, Regel `Host && Path(/webhook)`, Priorität 100, **ohne** Middleware. **Keine Coolify-Domain** – Coolify würde bei einer Domain mit Pfad den Pfad abschneiden und `/webhook/api/...` an CE durchreichen. |
| `https://renovate.krinke-it.cloud/outpost.goauthentik.io/` (Port 9000) | `renovate-authentik-outpost` | nein (Pfade des Outposts: Callback der Anmeldung, `start`, `sign_out`) | Eigene Labels: Router `renovate-outpost`, Regel `Host && PathPrefix`, Priorität 100, ohne Middleware (sonst Schleife). Nur https. |
| `https://renovate.krinke-it.cloud/mcp` (exakt) sowie `/.well-known/oauth-protected-resource…` und `/.well-known/oauth-authorization-server…` (Port 3000) | `renovate-dashboard` | nein bei Traefik; das Dashboard prüft das Agenten-Token (sonst 401) | Eigene Labels: Router `renovate-mcp`, Regel `Host && (Path(/mcp) \|\| PathPrefix(…) \|\| PathPrefix(…))`, Priorität 100, nur https, Middleware `renovate-mcp-ratelimit@docker`, Dienst `renovate-dashboard`. Siehe Abschnitt 11. |
| `https://renovate.krinke-it.cloud/` und alle anderen Pfade (auch `/api/...` und `/webhook/...`) | `renovate-dashboard` (Port 3000) | ja (Authentik, MFA nach Flow der Plattform, Gruppe `admin`) | Eigene Labels: Router `renovate-dashboard` (https, Middleware `renovate-authentik@docker`) und Router `renovate-dashboard-http` (Redirect auf https). Priorität 1. `GET /api/health` ist nur intern für den Healthcheck gedacht. |
| Job-, System- und Reporting-API von `renovate-ce` | `renovate-ce` | – | Kein Router. Nur im Stack-Netz erreichbar; das Dashboard nutzt sie mit `MEND_RNV_API_SERVER_SECRET`. |
| Postgres (Port 5432) | `postgres` | – | Kein Router, kein veröffentlichter Port. Nur im Stack-Netz erreichbar. |

**WICHTIG:** Für den Dienst `renovate-dashboard` in Coolify **keine Domain setzen**. Coolify würde sonst
einen zweiten, ungeschützten Router für `renovate.krinke-it.cloud` erzeugen. Der Dienst wird allein über
die Labels geroutet.

**Ablauf der Anmeldung:** Traefik fragt über die Middleware `renovate-authentik` (ForwardAuth) den Outpost
unter `http://renovate-authentik-outpost:9000/outpost.goauthentik.io/auth/traefik`. Ohne Sitzung antwortet der
Outpost mit 302 auf `https://login.krinke-it.cloud`; nach der Anmeldung (mit MFA, wie die Plattform es verlangt)
kommt der Browser über `/outpost.goauthentik.io/callback` zurück und landet auf der ursprünglichen Seite.
Mit Sitzung setzt der Outpost die `X-authentik-*`-Header, die Traefik an das Dashboard weiterreicht
(`authResponseHeaders`). Abmelden: Link `/outpost.goauthentik.io/sign_out` (`LOGOUT_URL` in
`dashboard/src/components/shell/nav-items.ts`).

**Sitzungsprüfung im Dashboard (Vertrauensgrenze):** Das Dashboard vertraut keinem eingehenden Header.
Der Proxy der Next-App (`dashboard/src/proxy.ts`, Logik in `dashboard/src/lib/session-check.ts`) ruft für
jede Anfrage `GET ${AUTHENTIK_OUTPOST_INTERNAL_URL}/outpost.goauthentik.io/auth/nginx` auf (in Produktion
`http://renovate-authentik-outpost:9000`, fest in der Compose-Datei) und reicht Cookie, `X-Original-URL` (aus
`X-Forwarded-Proto`, `-Host` und Pfad der Anfrage) sowie `X-Forwarded-Method`, `-Proto`, `-Host`, `-Uri` und `-For`
weiter, **nicht** aber `Authorization` (der Outpost würde Bearer- und Basic-Anmeldungen sonst als Sitzung werten).
Nur Status 200 mit nicht-leerem `X-authentik-username` gilt als gültige Sitzung; alles andere (401, 3xx, kein
Cookie, Outpost nicht erreichbar, Zeitlimit 3 s) ergibt 403. Eingehende `X-authentik-*`-, `Remote-*`- und
`x-dashboard-user`-Header werden entfernt, der Nutzer kommt nur aus der Antwort des Outposts
(`x-dashboard-user`, gelesen in `layout.tsx`). Positive Ergebnisse werden 30 s im Speicher gehalten (SHA-256 aus
Cookie und Host, höchstens 500 Einträge). Ausnahme ist exakt `GET /api/health`. Ist der Outpost nicht erreichbar,
steht höchstens einmal pro Minute eine kurze Meldung ohne Werte im Log. Warum dieser Endpunkt und nicht der
Traefik-Endpunkt: `openspec/changes/authentik-login/design.md`, Entscheidung 3 (mit Belegen aus dem Quelltext
von Authentik 2026.11.0).
Die Redirect-Middleware `renovate-redirect-https` ist an jedem Dienst mit http-Router identisch definiert
(`renovate-ce`, `renovate-dashboard`). Traefik blendet ungesunde Container aus; so hängen die http-Router der
anderen Dienste nicht davon ab, dass das Dashboard gesund ist.

**Coolify escapt `$` in Labels zu `$$`** (Befund aus dem Deploy am 2026-10-15). Ein Label mit
`${VARIABLE}` erreicht Traefik deshalb als wörtlicher Text, nicht als Wert. Labels enthalten darum keine
`${…}`-Platzhalter. Das war der Grund, den Proxy-Secret-Ansatz zu verwerfen.

**Coolify-Variable `DASHBOARD_PROXY_SECRET` entfernen:** Die Variable wird nicht mehr gebraucht und ist in
Coolify (und in `.env.production`) einzeln zu löschen, nur mit Freigabe des Betreibers.

Die Middleware `renovate-authentik` ist am Dienst `renovate-dashboard` als Label definiert (nicht am Outpost:
Traefik blendet Labels ungesunder Container aus, der Router stünde sonst ohne Middleware da):

- `forwardauth.address`: `http://renovate-authentik-outpost:9000/outpost.goauthentik.io/auth/traefik` (interne Adresse)
- `forwardauth.trustForwardHeader`: `true`
- `forwardauth.authResponseHeaders`: `X-authentik-username,X-authentik-groups,X-authentik-entitlements,X-authentik-email,X-authentik-name,X-authentik-uid,X-authentik-jwt,X-authentik-meta-jwks,X-authentik-meta-outpost,X-authentik-meta-provider,X-authentik-meta-app,X-authentik-meta-version`

Traefik prüft damit die Anmeldung vor dem Dashboard. Gegen gefälschte Header und Aufrufe am Router vorbei
schützt zusätzlich die Sitzungsprüfung im Dashboard (siehe oben).

**Outpost und Authentik** (Plattform-Seite, nicht in diesem Repo): Anwendung `renovate` (Modus `forward-auth`,
`forward_single`, `external_host` `https://renovate.krinke-it.cloud`, Zugriff für die Gruppe `admin`) und Outpost
`kit-ext-renovate` stehen im Register `external-apps.yaml` der kit-platform (`feature-documentation/external-apps.md`,
Abschnitt „Outpost im Stack des Tools"). Die Sitzung dauert 12 Stunden (`access_token_validity`). Sitzungen des
Outposts liegen im Speicher des Containers (`/dev/shm`): Ein Neustart von `renovate-authentik-outpost` beendet alle
Sitzungen, die Anmeldung geht dann ohne Passwort-Eingabe durch, solange die Authentik-Sitzung noch gilt.

**Ausfall von Authentik (fail-closed):** Fällt Authentik oder der Outpost aus, ist die Oberfläche gesperrt
(Traefik-Middleware: Fehler; Dashboard: 403). `/webhook` bleibt erreichbar, weil sein Router keine Middleware
trägt. Notweg laut kit-platform-Doku (Abschnitt „Notweg bei Authentik-Ausfall"): in Coolify am Dienst
`renovate-dashboard` das Label `traefik.http.routers.renovate-dashboard.middlewares` entfernen und den Stack neu
deployen. **Achtung:** Das Dashboard hat kein eigenes Login; es prüft die Sitzung aber selbst beim Outpost und
würde dann **alle** Anfragen mit 403 abweisen. Der Notweg öffnet die Oberfläche also nicht; er ist hier nur mit
zusätzlicher Änderung von `proxy.ts` wirksam und deshalb nicht vorgesehen. Praktischer Weg bei längerem Ausfall:
Authentik wiederherstellen (kit-platform), Renovate CE und Webhooks laufen unabhängig weiter, die Oberfläche
ist nur für die Dauer des Ausfalls nicht erreichbar.

## 4. Renovate CE

Die Fakten in diesem Abschnitt stammen aus der Doku der gepinnten Version 15.7.0
(`https://github.com/mend/renovate-ce-ee/tree/15.7.0/docs`, Dateien `configuration-options.md`,
`setup-for-github.md`, `overview.md`). Sie wurden für dieses Dokument nicht erneut online geprüft. Die Umsetzung im Repo (Dockerfiles,
`docker-compose.yaml`, `config.js`) wurde dagegen am Code gelesen.

- **Pflicht-Variablen:** `MEND_RNV_LICENSE_KEY`, `MEND_RNV_GITHUB_APP_ID`, `MEND_RNV_GITHUB_APP_KEY`,
  `MEND_RNV_WEBHOOK_SECRET`. Ohne Lizenzschlüssel beendet sich CE mit `FATAL`. Die Meldung nennt nur den
  Variablennamen (lokal geprüft, Task 4.2).
- **API-Secret:** Name `MEND_RNV_API_SERVER_SECRET`. Die Doku nennt früher `MEND_RNV_SERVER_API_SECRET`.
  Der Name ist Pflicht, sobald `MEND_RNV_API_ENABLED=true` gesetzt ist. Der Stack setzt beides.
- **Port:** `MEND_RNV_SERVER_PORT` steht im Stack auf `8080`. Das Image meldet Port 3000, die Doku nennt
  8080 als Default. Der Wert ist explizit gesetzt, damit Healthcheck und Coolify-Domain auf 8080 zeigen.
- **Health-Endpunkt:** `/health`. `curl` ist im Image vorhanden.
- **Webhook:** Pfad `/webhook`. Das Default-Secret ist `renovate`. Ein eigenes Secret ist Pflicht.
- **Cache:** `/tmp/renovate/cache` und `/tmp/renovate/repos`. Das Volume `renovate-cache` liegt auf
  `/tmp/renovate`. Die Werkzeuge unter `/opt/containerbase` sind nicht persistent. Deshalb setzt
  `renovate-ce/config.js` `containerbaseDir: "/tmp/renovate/cache/containerbase"`, damit der
  Download-Cache im Volume liegt und Redeploys übersteht.
- **Globale Konfiguration:** `/usr/src/app/config.js`. Die Datei wird per `COPY` ins Image gebacken,
  nicht gemountet (Begründung in `design.md`, Entscheidung 1: Datei-Mounts in Coolify greifen nur beim
  Anlegen).

**Was `renovate-ce/config.js` setzt:** `onboarding: false`, `requireConfig: "required"`,
`binarySource: "install"`, der `containerbaseDir` oben und optional eine Host-Regel für die Scaleway
Container Registry (`rg.nl-ams.scw.cloud`) sowie für die GitHub Container Registry (`ghcr.io`). Die Regeln greifen nur,
wenn `SCW_REGISTRY_SECRET_KEY` bzw. `GHCR_READ_TOKEN` gesetzt ist. Das Passwort kommt aus der Umgebung, nie aus der Datei.

Stand 2026-10-15:
- Die Registry `rg.nl-ams.scw.cloud/krinke-dockersolutions` ist öffentlich, Renovate liest ihre Tags ohne
  Anmeldung. Der Key ist deshalb leer, in Coolify und in `.env.production`.
- Die leere Variable in Coolify trägt noch das Häkchen „beim Build verfügbar“. Das ist harmlos, solange
  sie leer ist.
- Wird die Registry privat, wird der Key als reine Laufzeit-Variable ohne dieses Häkchen gesetzt.
  Secrets gehören nie in die Build-Variablen.
- `GHCR_READ_TOKEN` (GitHub-Token nur mit `read:packages`, Quelle Keeper, Record `platform/ghcr-reader` in
  kit-platform): als Laufzeit-Variable der Compose-Ressource in Coolify setzen, ohne Häkchen „beim Build
  verfügbar“, dann `renovate-ce` redeployen (nach Freigabe). Compose reicht die Variable an `renovate-ce` durch.
  Ohne Variable liest Renovate nur öffentliche GHCR-Images. Wert nur über Keeper, nie in Chat oder Commit.

**Was der Stack an Umgebung setzt** (`deploy/docker-compose.yaml`, Dienst `renovate-ce`): `MEND_RNV_ACCEPT_TOS=y`,
`MEND_RNV_PLATFORM=github`, `MEND_RNV_AUTODISCOVER_FILTER=Hiwamashi/*,Krinke-IT-Consulting/*`,
`MEND_RNV_DATA_HANDLER_TYPE=postgresql`, `MEND_RNV_API_ENABLED=true`, `MEND_RNV_API_ENABLE_JOBS=true`,
`MEND_RNV_API_ENABLE_SYSTEM=true`, `MEND_RNV_API_ENABLE_REPORTING=true` (Repo-Status für das Dashboard, z. B.
`GET /api/v1/orgs/{org}/-/repos`) sowie `PGHOST=postgres`, `PGPORT=5432`, `PGDATABASE=renovate_ce`, `PGUSER=renovate_ce` und
`PGPASSWORD` aus `RENOVATE_CE_DB_PASSWORD`.

## 5. Schritte von Hand

Reihenfolge wie in `tasks.md`, Gruppe 5. Jeder Schritt ist Handarbeit des Betreibers. Ein Agent bereitet
vor, führt aber kein Deploy ohne Freigabe aus (Spec `platform-deployment`, „Kein Deploy ohne Freigabe").

1. **DNS.** Ein A-Record auf `2.28.133.29`: `renovate.krinke-it.cloud`. Prüfen mit `dig +short renovate.krinke-it.cloud`.
   (Der frühere Eintrag `renovate-auth.krinke-it.cloud` wird nicht mehr gebraucht, Abschnitt 10.)
2. **Repo pushen.** Coolify baut die Images aus GitHub. Der Stand, den Coolify baut, ist der Stand auf
   dem Remote-Branch.
3. **Coolify-Ressource anlegen.**
   - Typ: Docker Compose, neues Projekt „Renovate", Server `gentle-goose`.
   - Repo `Krinke-IT-Consulting/renovate`, Base Directory `/deploy`, Compose-Datei `/docker-compose.yaml`.
   - **Keine Domains** in Coolify setzen. Alle Router stehen als Labels in `deploy/docker-compose.yaml`.
   - Variablen aus `.env.production` übertragen (Namen aus `.env.example`). `AUTHENTIK_OUTPOST_TOKEN` setzt der Betreiber aus
     Keeper (Record `platform/authentik-outpost-ext-renovate`, Feld `password`) als reine Laufzeit-Variable.
     `AUTHENTIK_OUTPOST_INTERNAL_URL` ist keine Coolify-Variable, sie steht fest in der Compose-Datei. Leere optionale Werte weglassen,
     also `SCW_REGISTRY_SECRET_KEY` und `GHCR_READ_TOKEN`, wenn sie leer sind.
   - `MEND_RNV_GITHUB_APP_KEY` ist ein PEM-Schlüssel und wird als mehrzeiliger Wert eingetragen.
   - Namen per `list_env_keys` abgleichen, nie Werte ausgeben.
4. **Deploy nur nach ausdrücklicher Freigabe.**
5. **Prüfungen nach dem Deploy** (Task 5.3):
   - `postgres`, `renovate-authentik-outpost` und `renovate-dashboard` sind gesund. `renovate-ce` wird erst nach
     Schritt 7 gesund, weil App-ID und Key fehlen, bis die GitHub App existiert.
   - Für `renovate.krinke-it.cloud` gibt es nur die eigenen Router `renovate-webhook`, `renovate-outpost` und
     `renovate-dashboard` (plus http-Pendants), keinen von Coolify erzeugten; nur der Dashboard-Router trägt
     die Middleware.
   - `curl -i https://renovate.krinke-it.cloud/webhook/api/jobs` ohne Sitzung endet am Login.
   - `curl -sI https://renovate.krinke-it.cloud/` ohne Sitzung leitet auf `login.krinke-it.cloud` um.
   - `https://renovate.krinke-it.cloud/api/` erreicht CE nicht. Die Anfrage endet am Login.
   - Port 5432 ist von außen geschlossen.
   - Die Labels der Router sind dokumentiert (Abschnitt 8).
   - Greift die Forward-Auth nicht, sofort stoppen (mit Freigabe) und auf den Raw-Modus umstellen.
6. **Anmelden.** Seit dem Change `authentik-login` gibt es hier keinen Nutzer und kein TOTP mehr einzurichten:
   Konten, MFA und Gruppe `admin` liegen in Authentik (Plattform kit-platform). Danach
   `https://renovate.krinke-it.cloud` im Browser öffnen, bei `login.krinke-it.cloud` anmelden; das Dashboard
   zeigt im Kopf den Benutzernamen aus `X-authentik-username`.
7. **GitHub App anlegen** (Abschnitt 6). App-ID und PEM-Key in `.env.production` und in Coolify eintragen,
   danach Redeploy nach Freigabe.

## 6. GitHub App „Krinke IT Renovate"

| Feld | Wert |
|---|---|
| Webhook-URL | `https://renovate.krinke-it.cloud/webhook` |
| Webhook-Secret | gleicher Wert wie `MEND_RNV_WEBHOOK_SECRET` (nie im Klartext in Doku oder Chat) |
| Installation | in `Hiwamashi` und `Krinke-IT-Consulting`, zunächst nur für ein Test-Repo |
| App-ID und PEM-Key | in `.env.production` und in Coolify als `MEND_RNV_GITHUB_APP_ID` und `MEND_RNV_GITHUB_APP_KEY` |

**Repository-Rechte:**

| Recht | Stufe |
|---|---|
| Administration | read |
| Checks | read and write |
| Commit statuses | read and write |
| Contents | read and write |
| Dependabot alerts | read (optional, für Sicherheitsupdates empfohlen) |
| Issues | read and write |
| Metadata | read |
| Pull requests | read and write |
| Workflows | read and write |

**Organisations-Rechte:** Members, read.

**Events:** Security Advisory, Check run, Check suite, Issues, Pull request, Push, Repository, Status.

Quelle: `docs/setup-for-github.md` von `mend/renovate-ce-ee` in Version 15.7.0 (Task 1.3). Gegenüber
dem PRD kommen die Events Check suite, Repository und Security Advisory hinzu; Checks ist Lesen und
Schreiben statt nur Lesen.

Wichtig: CE bleibt ohne App-ID und Key ungesund. Erst nach dem Eintragen und Redeploy ist der Dienst
gesund. Der Webhook-Test (Task 5.5) prüft: Die Zustellung „ping" zeigt in GitHub Status 2xx. Eine Anfrage
ohne gültige Signatur wird abgewiesen.

## 7. Werte rotieren

Die selbst erzeugten Werte stehen mit Name, Herkunft, Zweck, Ablage und Folgen eines Wechsels in
`feature-documentation/secrets-register.md`. Dort steht auch das Muster zum Neuerzeugen. Die Werte von Menschen (Lizenzschlüssel, App-ID, PEM-Key, optional
Scaleway-Schlüssel, optional GHCR-Token) stehen nicht im Register.

Die Besonderheiten, die im Register nur knapp stehen:

- **Webhook-Secret:** Wert in `.env.production` und in Coolify ändern, Redeploy von `renovate-ce`, **und**
  im Feld „Webhook secret" der GitHub App denselben Wert setzen. Sonst lehnt CE alle Webhooks ab.
- **Datenbank-Passwörter** (`POSTGRES_PASSWORD`, `RENOVATE_CE_DB_PASSWORD`, `DASHBOARD_DB_PASSWORD`): Das
  Init-Skript legt die Rollen nur bei leerem Volume an. Ein Wechsel im Betrieb geht deshalb per
  `ALTER ROLE <rolle> PASSWORD ...` in der Datenbank. Danach die Variable in Coolify anpassen und
  `renovate-ce` neu starten. Das Passwort nie in eine Kommandozeile schreiben, die im Verlauf landet.
- **`AUTHENTIK_OUTPOST_TOKEN`:** Nicht hier erzeugbar. Neu: in kit-platform den Keeper-Record löschen und
  `scripts/outpost-token.sh --app renovate` erneut ausführen, Wert aus Keeper in `.env.production` und Coolify
  ersetzen, `renovate-authentik-outpost` neu starten (`external-apps.md`, Abschnitt Outpost-Token). Bis dahin ist die
  Oberfläche gesperrt.
- **`MEND_RNV_API_SERVER_SECRET`:** Wird von `renovate-ce` und `renovate-dashboard` genutzt. Wert in Coolify
  ändern und beide gemeinsam neu deployen (ein Redeploy des Stacks), sonst weist CE das Dashboard ab.
- **`MEND_RNV_GITHUB_APP_ID` und `MEND_RNV_GITHUB_APP_KEY`:** Ebenfalls von CE und Dashboard genutzt; Wechsel
  mit gemeinsamem Redeploy.

## 8. Erkenntnisse aus dem ersten Deploy

Historie aus der Zeit mit Authelia (bis zum Change `authentik-login`); Namen wie `renovate-authelia` und
`renovate-auth.krinke-it.cloud` beschreiben den damaligen Stand und gelten nicht mehr.

Deploy des Abgleichs am 2026-10-16 (Phase 5 des Changes `dashboard`):

- Migrationen `0001` und `0002` beim Start angewendet. Beide Quellen (`github`, `ce`) melden nach etwa
  einer Minute einen erfolgreichen Durchlauf ohne Teilfehler und ohne Rate-Limit-Pause.
- 27 Repos (Hiwamashi 14, Krinke-IT-Consulting 13), alle mit CE-Status. 540 Jobs übernommen (je Repo die
  letzten 20). Renovate CE lässt also stündlich auch Repos ohne `renovate.json` laufen; diese enden sofort.
- Ein Fehlalarm: `missing_build_check` für `Krinke-IT-Consulting/renovate`. Das Repo ruft den Build-Check
  als Quelle lokal über `build-check-self.yml` auf, nicht über die Aufruf-Datei.

Deploy der Sitzungsprüfung am 2026-10-15 (Coolify-Variable `DASHBOARD_PROXY_SECRET` vorher gelöscht):

- Alle vier Dienste gesund. Das Dashboard hat seine Migration angewendet und den Tenant angelegt.
- Direkter Aufruf aus dem Projektnetz ohne Sitzung: 403. Mit `Remote-User: admin` und gefälschtem Cookie:
  403. `GET /api/health`: 200 `{"status":"ok"}`.
- `/webhook` ohne Signatur: 401. Startseite ohne Login: 302 zu `renovate-auth.krinke-it.cloud`.
- Reporting-API von CE antwortet (`/api/v1/orgs`): beide Owner, 27 Repos.

Deploy des Dashboards am 2026-10-15 (Coolify 4.4.6):

- **Coolify escapt `$` in Labels zu `$$`.** Aus `${DASHBOARD_PROXY_SECRET}` im Label wurde wörtlicher Text;
  Traefik schickte den Platzhalter statt des Werts. Der Proxy-Secret-Ansatz ist deshalb verworfen
  (Entscheidung 4 im Change `dashboard`).
- **Coolify ignoriert `networks: coolify`.** Die Dienste hängen nur im Projektnetz des Stacks, das sie mit
  `coolify-proxy` teilen.

Erstes Deploy am 2026-10-14 (Coolify 4.4.6, Traefik 3.6.25):

- **Pflichtprüfung `${VAR:?}` bricht den Build ab.** Coolify ruft `docker compose build` nur mit
  den Build-Variablen auf (`--env-file /artifacts/build-time.env`). Laufzeit-Secrets fehlen dort.
  Deshalb prüft `renovate-ce/check-env.sh` die Pflichtwerte beim Containerstart.
- **Coolify ergänzt `ARG`-Zeilen** in jedem Dockerfile (für `COOLIFY_*` und alle Build-Variablen).
  Secrets deshalb nie als Build-Variable markieren.
- **Compose-Domain mit Port:** Die Coolify-API verwirft den Port (`:9091`) aus der Domain. Daher
  routet der Stack alle Ziele über eigene Labels; Coolify-Domains sind leer.
- **Die CLI kann den Pfad der Compose-Datei nicht setzen**; Coolify sucht `docker-compose.yaml`
  im Base Directory.
- **Eigene Labels und Netz `coolify` werden unverändert übernommen.** Der Certresolver heißt
  `letsencrypt`, die Entrypoints `http` und `https`. Die Zertifikate kamen innerhalb einer Minute.
- **Prüfungen ohne Sitzung** (alle bestanden):

  | Anfrage | Ergebnis |
  |---|---|
  | `GET /`, `/api/jobs`, `/api/v1/jobs`, `/webhook/`, `/webhook/api/jobs`, `/health` | 302 auf `renovate-auth.krinke-it.cloud` |
  | `http://renovate.krinke-it.cloud/` | 301 auf https |
  | `GET /webhook` | 404 von CE (nur POST) |
  | `POST /webhook` ohne bzw. mit falscher Signatur | 401 |
  | `https://renovate-auth.krinke-it.cloud/api/health` | 200 |
  | Ports 5432, 8080, 9091 von außen | geschlossen |

- **Authelia beendet sich beim ersten Start einmal** (legt die Nutzerdatei an) und startet danach
  neu; Coolify zählt das als einen Crash-Neustart.
- **Renovate CE meldet sich als App `krinke-it-renovate[bot]` an**; ohne Installation findet die
  App-Synchronisation 0 Repos.
- **System-API nachträglich eingeschaltet** (`MEND_RNV_API_ENABLE_SYSTEM=true`): ohne sie liefern
  `POST /system/v1/sync` und `/system/v1/jobs/add` 404. Aufruf nur im Container, z. B.
  `docker exec <renovate-ce> sh -c 'curl -X POST -H "Authorization: Bearer $MEND_RNV_API_SERVER_SECRET" http://localhost:8080/system/v1/sync'`
  — das Secret verlässt den Container dabei nicht.
- **Erste Installation** (nur `Krinke-IT-Consulting/renovate`): Webhooks `installation.created` und
  `issues.opened` kamen an; Renovate legte Issue #1 „Dependency Dashboard“ an (Postgres v18 wartet
  auf Freigabe, Minor-Gruppe wartet auf den Zeitplan).
- **Postgres-Major im eigenen Stack gesperrt** (Regel in `renovate.json`): Der Sprung braucht Dump
  und Wiederherstellung und wird bewusst als eigener Change gemacht.
- **Neustart-Test (Task 5.6):** Redeploy und Neustart am 2026-10-14; Werkzeug-Cache, TOTP-Datenbank
  und Nutzerdatei blieben erhalten, alle Dienste nach rund einer Minute gesund.
- **Zeitzonen:** GitHub zeigt Zustellungen in Ortszeit, Coolify- und Container-Logs in UTC.

## 9. Bekannte Grenzen

- **Sitzungen im Speicher.** Ein Neustart des Outposts beendet alle Sitzungen (Dateispeicher im Container unter
  `/dev/shm`). Eine Anmeldung bei Authentik gilt weiter; es gibt keine Hochverfügbarkeit des Outposts.
- **Kein Inaktivitäts-Timeout.** Authentik begrenzt die Sitzung auf 12 Stunden (Provider `access_token_validity`);
  die frühere Grenze von einer Stunde Inaktivität (Authelia) gibt es nicht mehr.
- **Kein Backup im MVP.** Backups sind laut PRD ein Nice-to-have und nicht Teil dieses Changes. Die Daten
  lassen sich aus GitHub und CE neu aufbauen. Konten und MFA liegen in Authentik und werden dort gesichert.
- **Init-Skript der Datenbank läuft nur einmal.** Ein Fehler darin erfordert das Löschen des Volumes
  `postgres-data`. Spätere Änderungen an den Rollen sind Handarbeit.
- **Kein Monitoring und keine Benachrichtigungen** (Nicht-Ziel in `design.md`).
- **Rückweg.** Die Coolify-Ressource stoppen (laut `design.md`). Andere Dienste auf dem Server bleiben
  unberührt.
- **Redeploy bei jeder Konfigurationsänderung.** Die Konfiguration steckt im Image. Eine Änderung an
  `config.js` braucht einen neuen Build.

## 10. Umstellung auf Authentik (Runbook, Change `authentik-login`)

Jeder Schritt ist Handarbeit des Betreibers oder braucht seine ausdrückliche Freigabe (Spec
`platform-deployment`, „Kein Deploy ohne Freigabe"). Ein Agent bereitet nur vor.

**Voraussetzung (Plattform, kit-platform):** Anwendung `renovate` und Outpost `kit-ext-renovate` sind angelegt, der
Token liegt in Keeper (`scripts/outpost-token.sh --app renovate --check` meldet Erfolg), das Konto des Betreibers
ist in der Gruppe `admin`, die MFA ist für den Flow eingerichtet.

**Rollout-Reihenfolge:**

1. **Token setzen.** `AUTHENTIK_OUTPOST_TOKEN` aus Keeper (Record `platform/authentik-outpost-ext-renovate`, Feld
   `password`) als **Laufzeit-Variable** der Compose-Ressource in Coolify setzen (ohne „beim Build verfügbar"), den
   Namen auch in `.env.production` führen. Wert nie in Chat, Commit oder Log. Mit `list_env_keys` den Namen prüfen.
2. **Merge.** Den PR des Changes mergen (Review durch den Betreiber).
3. **Deploy** nur mit Freigabe. Beim Deploy entfällt `renovate-authelia`; der Stack hat danach die Dienste
   `postgres`, `renovate-ce`, `renovate-authentik-outpost` und `renovate-dashboard`.
4. **Prüfen:**
   - `renovate-authentik-outpost` und `renovate-dashboard` sind gesund; im Log des Outposts steht keine Meldung zum
     Token oder zur Verbindung (Wert nie ausgeben).
   - `curl -sI https://renovate.krinke-it.cloud/` ohne Sitzung: 302 auf `https://login.krinke-it.cloud/...`.
   - Im Browser: Anmeldung bei `login.krinke-it.cloud` **mit MFA**, Rückkehr auf `https://renovate.krinke-it.cloud/`.
   - Das Dashboard zeigt im Kopf den Benutzernamen (aus `X-authentik-username`); „Abmelden" beendet die Sitzung.
   - `curl -i -X POST https://renovate.krinke-it.cloud/webhook` ohne Signatur: 401 von Renovate CE, **ohne**
     Umleitung zum Login (Webhook bleibt öffentlich).
   - `https://renovate.krinke-it.cloud/api/jobs` ohne Sitzung endet am Login, nicht bei CE.
   - Direktaufruf aus einem anderen Container (`curl http://renovate-dashboard:3000/` mit gefälschtem
     `X-authentik-username: admin`, ohne Cookie): 403.
5. **Aufräumen** (erst nach erfolgreicher Prüfung, mit Freigabe):
   - Coolify-Variablen `AUTHELIA_SESSION_SECRET`, `AUTHELIA_STORAGE_ENCRYPTION_KEY`,
     `AUTHELIA_IDENTITY_VALIDATION_RESET_PASSWORD_JWT_SECRET` und `AUTHELIA_INTERNAL_URL` (falls vorhanden) löschen,
     ebenso die Zeilen in `.env.production` und `dashboard/.env.local` (dort `AUTHENTIK_OUTPOST_INTERNAL_URL`
     statt `AUTHELIA_INTERNAL_URL`).
   - Docker-Volume `authelia-data` des Stacks auf `gentle-goose` entfernen (enthält Nutzerdatei und TOTP-Daten der
     alten Authelia; vorher nichts mehr benötigt).
   - **DNS:** A-Record `renovate-auth.krinke-it.cloud` löschen (offene manuelle Aufgabe; der Hostname wird nicht mehr
     geroutet). Zertifikat und Router verschwinden mit dem Deploy.

**Rückweg:** Vor dem Merge liegt der alte Stand auf `main`. Nach dem Deploy: Revert des Merge-Commits und neues
Deploy stellt Authelia wieder her; das Volume `authelia-data` darf deshalb erst nach der Prüfung gelöscht werden.

**Notweg bei Authentik-Ausfall:** siehe Abschnitt 3 („Ausfall von Authentik"). Renovate CE und der Webhook laufen
weiter, die Oberfläche ist für die Dauer des Ausfalls gesperrt.

## 11. MCP-Zugang für Agenten (Change `agent-mcp-zugang`)

Quelle: `openspec/changes/agent-mcp-zugang/design.md`, Entscheidung 9. Der Rollout braucht eine ausdrückliche
Freigabe des Betreibers; ein Agent bereitet nur vor.

**Router `renovate-mcp`** (Labels am Dienst `renovate-dashboard`, `deploy/docker-compose.yaml`):

- Regel: `Host(renovate.krinke-it.cloud) && (Path(/mcp) || PathPrefix(/.well-known/oauth-protected-resource) ||
  PathPrefix(/.well-known/oauth-authorization-server))`, Priorität 100, Entrypoint `https`, TLS mit Certresolver
  `letsencrypt`, Dienst `renovate-dashboard` (derselbe Port 3000).
- **Keine Forward-Auth-Middleware.** Die Anmeldung der Agenten ist das Token (`Authorization`-Header); die Route
  `/mcp` im Dashboard prüft es vor jeder weiteren Arbeit und antwortet ohne gültiges Token mit 401. Die
  OAuth-Erkennungspfade beantwortet das Dashboard mit 404.
- `Path(/mcp)` ist exakt. `/mcpx`, `/mcp/…` und alle anderen Pfade fallen auf den Router `renovate-dashboard`
  (Priorität 1) und liegen weiter hinter Authentik. Der Router `renovate-dashboard` trägt unverändert die
  Middleware `renovate-authentik@docker`.
- Kein http-Router: Anfragen auf http landen beim Catch-all-Redirect des Dashboards (`renovate-dashboard-http`).

**Rate-Limit** (Middleware `renovate-mcp-ratelimit`, am selben Dienst definiert): `average=60`, `period=1m`,
`burst=20`, also 60 Anfragen je Minute und Quelladresse mit einem Burst von 20. Traefik antwortet darüber mit 429.
Die Quelladresse ist die Adresse der Verbindung zu Traefik; steht künftig ein Proxy davor, muss `ipStrategy` gesetzt
werden, sonst teilen sich alle Clients ein Limit. Startwert; nach den ersten Wochen anhand der Traefik-Logs
nachstellen (offene Frage in `design.md`). Wert und Schutz (256 Bit Token, Hash-Speicherung, Stufen) ergänzen
einander, das Limit ersetzt sie nicht.

**Prüfschritte nach dem Deploy** (nur mit Freigabe; kein Token-Wert in Chat, Log oder Bericht):

1. Router in Traefik/Coolify vorhanden, Zertifikat gültig, Dashboard und `renovate-ce` gesund.
2. `curl -i -X POST https://renovate.krinke-it.cloud/mcp` ohne Token: **401** mit `WWW-Authenticate: Bearer`,
   **keine** Umleitung zum Login (302).
3. `curl -i https://renovate.krinke-it.cloud/mcpx` ohne Sitzung: 302 auf `login.krinke-it.cloud` (Authentik).
4. `curl -i https://renovate.krinke-it.cloud/` und `/api/jobs` ohne Sitzung: weiter 302 auf Authentik.
5. `curl -i https://renovate.krinke-it.cloud/.well-known/oauth-protected-resource`: 404 vom Dashboard, nicht 302.
6. `GET /mcp` ohne und mit Token: 405 bzw. 401, nie Daten.
7. Rate-Limit: wiederholte `POST /mcp` ohne Token (mehr als 80 in einer Minute) liefern ab dann 429.
8. Mit einem Token der Stufe 0 (Token über `/agenten` angelegt) `tools/list` aufrufen: nur lesende Werkzeuge.
   Den Token-Wert dafür aus der Zwischenablage oder Umgebungsvariable lesen, nie als Klartext in die Kommandozeile
   eines protokollierten Verlaufs schreiben.

**Rückweg:**

1. **Sofort:** alle Agenten-Tokens auf `/agenten` widerrufen. Das wirkt ohne Deploy, `/mcp` antwortet danach nur
   noch 401.
2. **Pfad schließen:** in `deploy/docker-compose.yaml` die Labels `renovate-mcp` und `renovate-mcp-ratelimit`
   entfernen und den Stack neu deployen (mit Freigabe). `/mcp` fällt dann auf den Dashboard-Router hinter Authentik.
3. Die Tabelle `agent_tokens` darf bleiben (rein additiv).
