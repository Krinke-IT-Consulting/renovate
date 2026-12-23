# Design

## Kontext

Plattform-Seite (kit-platform, `feature-documentation/external-apps.md`, nicht Teil dieses Changes): Anwendung
`renovate`, `mode: forward-auth`, `external_host: https://renovate.krinke-it.cloud`, Gruppe `admin`, Outpost
`kit-ext-renovate` (Typ `proxy`, `forward_single`), Token in Keeper (`platform/authentik-outpost-ext-renovate`,
Feld `password`). Die Vorlage für Compose und Traefik steht dort im Abschnitt „Outpost im Stack des Tools".
Der Authentik-Server läuft in Version 2026.11.0.

## Entscheidungen

### 1. Authelia entfällt vollständig

Dienst, `deploy/authelia/`, `deploy/scripts/setup-authelia-user.sh`, Volume `authelia-data`, die drei
`AUTHELIA_*`-Secrets und `AUTHELIA_INTERNAL_URL` werden entfernt (Repo-Seite). Im Secrets-Register bleiben die drei
Secrets als „entfällt" stehen, bis der Betreiber die Coolify-Variablen gelöscht hat. Der Hostname
`renovate-auth.krinke-it.cloud` wird nicht mehr geroutet; der DNS-Eintrag wird nur als offene manuelle Aufgabe
geführt (Task 5.4), nichts wird automatisch gelöscht. Archivierte Changes bleiben unverändert (Historie).

### 2. Outpost im Stack, mit eigenem Dienstnamen

- **Im Stack des Tools**, wie in der Plattform-Doku vorgesehen: Traefik des Servers erreicht ihn im Docker-Netz.
  Über das Internet ersetzt ein vorgelagertes Traefik `X-Forwarded-Host`, und Authentik fände die Anwendung nicht.
- **Dienstname `renovate-authentik-outpost`** statt `authentik-outpost` (Abweichung vom Beispiel der Vorlage). Compose
  trägt Dienstnamen als Alias in das geteilte Proxy-Netz `coolify` ein; andere Stacks auf `gentle-goose` betreiben
  ebenfalls einen Outpost. Gleiche Aliase würden die Forward-Auth-Aufrufe reihum an den falschen Outpost schicken. Das
  Repo löst dasselbe Problem bereits für `renovate-dashboard` und die frühere Authelia mit dem Präfix.
  Middleware heißt aus demselben Grund `renovate-authentik` (Traefik führt Middleware-Namen global).
- **Kein `${AUTHENTIK_OUTPOST_TOKEN:?...}`** (Abweichung vom Beispiel der Vorlage). Coolify ruft `docker compose build`
  nur mit Build-Variablen auf; Laufzeit-Secrets fehlen dort, und `:?` bricht den Build ab (Befund vom Deploy
  2026-10-14, `betrieb-coolify.md` Abschnitt 8). Das Token bleibt Laufzeit-Variable; ohne Token startet der Outpost
  nicht, und das Dashboard weist alles mit 403 ab.
- **Middleware am Dashboard definiert**, nicht am Outpost: Traefik blendet ungesunde Container samt Labels aus. Wäre die
  Middleware am Outpost definiert, fehlte sie bei einem kranken Outpost, und der Router ginge ohne Middleware offen.
  So bleibt die Middleware bekannt, der Forward-Auth-Aufruf scheitert, und die Anfrage wird abgewiesen.
- **Router für `/outpost.goauthentik.io/`** mit Priorität 100, ohne Middleware, nur https; der Dashboard-Router hat
  Priorität 1 und trägt die Middleware. `traefik.docker.network=coolify` an Outpost und Dashboard.
- **`depends_on` des Dashboards auf den Outpost mit `service_started`** (vorher `service_healthy` bei Authelia): Ein
  Ausfall von Authentik soll das Dashboard nicht in einen Neustart-Zyklus schicken; es sperrt ohnehin pro Anfrage.
  Das Image bringt einen eigenen Healthcheck mit (`lifecycle/container/proxy.Dockerfile:68`,
  `/authentik healthcheck proxy`).

### 3. Sitzungsprüfung im Dashboard: `/outpost.goauthentik.io/auth/nginx`

Das Dashboard bleibt die Vertrauensgrenze (Defense in depth): Es prüft für jede Anfrage selbst, ob eine gültige
Sitzung besteht, und vertraut keinem eingehenden Header.

**Befund aus dem Quelltext** (Repository `goauthentik/authentik`, Tag `version/2026.11.0`). Das Proxy-Outpost ist in
dieser Version ein Rust-Programm (`src/outpost/proxy/`); das frühere Go-Paket
`internal/outpost/proxyv2/application/mode_forward.go` gibt es im Tag nicht mehr (der Pfad `internal/outpost/proxyv2`
fehlt im Baum). Maßgeblich sind:

- **Routen** (`src/outpost/proxy/application/mod.rs:142-163`): Im Modus `forward_single`/`forward_domain` hängen
  `/outpost.goauthentik.io/auth/{caddy,envoy,nginx,traefik}` am Router der Anwendung (nginx: Zeile 156-159).
- **nginx-Endpunkt** (`src/outpost/proxy/application/handlers/forward.rs:178-222`, `handle_nginx`):
  - Die ursprüngliche Adresse kommt aus dem Header `X-Original-URL` (`nginx_forward_url`, Zeile 33-37). Fehlt er oder
    ist er keine gültige URL, antwortet der Outpost mit 500 (Zeile 184-197); das Dashboard behandelt jede 5xx-Antwort
    als „nicht gültig" und meldet sie (rate-limitiert) im Log.
  - Gültige Sitzung (`check_auth`, Zeile 199-205): Antwort 200 mit den Nutzer-Headern (`forward_authenticated_response`,
    Zeile 73-90). Die Header setzt `add_upstream_headers` (`src/outpost/proxy/headers.rs:102-118`):
    `X-authentik-username` (= `preferred_username`), `-groups`, `-entitlements`, `-email`, `-name`, `-uid`, `-jwt`,
    `-meta-*`.
  - **Ohne Sitzung: 401** `unauthorized request` (Zeile 221), nicht 302. Zwei Ausnahmen liefern 200 **ohne**
    Nutzer-Header: Pfade der Ausnahmeliste (`skip_path_regex`, Zeile 212-214) und die Endpunkte des Outposts selbst
    (`is_outpost_endpoint`, Zeile 39-51 und 216-218). Das Dashboard verlangt deshalb zusätzlich einen nicht leeren
    `X-authentik-username`; 200 ohne Nutzer gilt als ungültig. Ohne Sitzung beantwortet der Endpunkt
    Pfade mit `.`/`..`-Segmenten immer mit 401 (Zeile 209-211).
  - Tests im Tag belegen das Verhalten (`handlers/mod.rs:632` `nginx_outpost_endpoint_is_exempt`, `:640`
    `nginx_non_canonical_paths_are_not_exempt`; `forward.rs:291` und `:303` für die Header `X-Original-URL`).
- **Der Traefik-Endpunkt** (`handle_traefik`, Zeile 225-231, über `forward_header_auth`, Zeile 94-142) liest
  `X-Forwarded-Proto/-Host/-Uri` (Zeile 25-30) und antwortet ohne Sitzung mit **302** auf die Anmeldung
  (`auth_start`, `handlers/mod.rs:127`). Für Traefik ist das richtig; für eine interne Prüfung, die „gültig oder
  nicht" braucht und keine Umleitung verfolgen soll, ist der nginx-Endpunkt mit seinem 401 die klarere Wahl. Beide
  Endpunkte prüfen die Sitzung identisch (`check_auth`).
- **Auswahl der Anwendung** (`src/outpost/proxy/handlers.rs:43-53`): Der Outpost wählt per Host; hat er nur eine
  Anwendung (hier genau eine: `renovate`), nimmt er sie unabhängig vom Host. Der interne Aufruf mit dem Host
  `renovate-authentik-outpost:9000` trifft deshalb die richtige Anwendung.
- **Sitzung per Cookie** (`src/outpost/proxy/auth.rs:205-209` und `226-232`): Der Outpost liest die Sitzungs-ID aus
  dem Cookie `authentik_proxy_<hex>` (`cookie.rs`, Name aus der Client-ID) und lädt die Claims aus seinem
  Sitzungsspeicher. Danach (`auth.rs:234-250`) wertet er einen `Authorization`-Header als Bearer- oder Basic-Anmeldung.
  Das Dashboard schickt deshalb **nie** `Authorization` mit: Nur die Cookie-Sitzung zählt.
- **Sitzungsspeicher** (`application/mod.rs:107`): Bei Outposts außerhalb des Servers liegen Sitzungen als Dateien im
  `temp_dir` (im Image `TMPDIR=/dev/shm/`). Ein Neustart des Outpost-Containers beendet alle Sitzungen.

**Umsetzung** (`dashboard/src/lib/session-check.ts`):

- `GET {AUTHENTIK_OUTPOST_INTERNAL_URL}/outpost.goauthentik.io/auth/nginx`, `redirect: manual`, Zeitlimit 3 s.
- Gesendet werden `Cookie`, `X-Original-URL` (`<proto>://<host><pfad><query>`, Proto aus `x-forwarded-proto` mit
  Standard `https`, Host aus `x-forwarded-host` oder `host`), `X-Forwarded-Method`, `-Proto`, `-Host`, `-Uri`,
  optional `-For`, `Accept`. Kein `Authorization`.
- Gültig nur bei Status 200 **und** nicht leerem `X-authentik-username`; `X-authentik-name` und `-email` werden
  übernommen. Alles andere (401, 3xx, 4xx, 5xx, kein Cookie, Netzfehler, Zeitlimit) ergibt 403 (fail-closed). Den
  Nutzer bestimmt nur diese Antwort; er wird als `x-dashboard-user` an die App weitergereicht.
- `proxy.ts` entfernt aus der eingehenden Anfrage alle Header, die mit `x-authentik-` oder `remote-` beginnen,
  sowie `x-dashboard-user` (`isStrippedHeader`). Der Präfix statt einer festen Liste, weil der Outpost frei wählbare
  `additionalHeaders` setzen kann (`headers.rs:125-131`).
- Cache, Ausnahme `GET /api/health` und Log ohne Werte bleiben wie bisher.
- Env-Variable `AUTHENTIK_OUTPOST_INTERNAL_URL` (Schema `env.ts`: nicht leer, http(s)); in Produktion fest in der
  Compose-Datei (`http://renovate-authentik-outpost:9000`), keine Coolify-Variable. Fehlt sie, antwortet das Dashboard
  mit 403 und loggt einmal.

### 4. Webhook bleibt ohne Middleware

Der Router `renovate-webhook` (Regel `Host && Path(/webhook)`, Priorität 100) bleibt unverändert, ohne Middleware.
Renovate CE prüft die Signatur des Webhook-Secrets. Der Router des Outposts betrifft nur `/outpost.goauthentik.io/`.

### 5. Abmeldung

`LOGOUT_URL` zeigt auf `/outpost.goauthentik.io/sign_out` (relativ, derselbe Host; Router des Outposts). Der Outpost
beendet die Sitzung und leitet zu Authentiks End-Session-Endpunkt weiter (`handlers/mod.rs:316-359`
`handle_sign_out`). Der bisherige Link auf `renovate-auth.krinke-it.cloud/logout` fällt mit dem Hostnamen weg. Der
Link ist ein einfaches `<a>`, kein `next/link` (kein Prefetch, der abmelden würde).

### 6. Gespeicherte Nutzernamen

`rollout_action.triggered_by` und `audit_log.actor` speichern Text. Bestehende Einträge tragen den Authelia-Nutzer,
neue den Authentik-Benutzernamen. Es gibt keine Migration; nur Kommentare im Code und die Datenmodell-Doku nennen
jetzt Authentik (und erwähnen die älteren Einträge).

### 7. Sitzungsdauer: Verhaltensänderung

Authelia erzwang 12 Stunden Laufzeit und 1 Stunde Inaktivität. Authentik begrenzt die Sitzung über den Provider
(`access_token_validity = "hours=12"`, kit-platform); eine Inaktivitätsgrenze gibt es nicht. Die Spec
`access-protection` verlangt deshalb nur noch 12 Stunden. Das ist eine bewusste Änderung der Plattformvorgabe.

### 8. Version des Outposts

Der Outpost soll dieselbe Version wie der Authentik-Server haben (Plattform-Doku). Das Image ist auf `2026.11.0`
gepinnt, Renovate hält es in diesem Repo wie die anderen Images aktuell. Ein Renovate-PR, der die Version über den
Server hebt, wird erst nach dem Server-Update gemergt (Spec `platform-deployment`, „Images gepinnt").

### 9. Rollout und Notweg

Reihenfolge (Betreiber): Token in Coolify setzen, mergen, deployen, prüfen, danach Authelia aufräumen (Volume,
Variablen, DNS). Ein Agent deployt nichts ohne Freigabe. Der in der Plattform-Doku beschriebene Notweg bei
Authentik-Ausfall (Middleware-Label entfernen) öffnet hier die Oberfläche nicht: Das Dashboard prüft die Sitzung
selbst beim Outpost und weist ohne Authentik alles ab. Das ist gewollt (kein ungeschütztes Dashboard); `/webhook` und
Renovate CE laufen unabhängig. Die Betriebsdoku sagt das ausdrücklich.

## Risiken

- **Outpost startet nicht** (Token fehlt, falsch oder Authentik nicht erreichbar): Oberfläche gesperrt (403 vom
  Dashboard, Traefik-Fehler an der Middleware). Prüfung nach dem Deploy deckt es ab (Task 5.2).
- **Version-Drift** zwischen Outpost und Server: siehe Entscheidung 8.
- **Name der Middleware/Router kollidiert** mit anderen Stacks: durch Präfix `renovate-` ausgeschlossen.
- **`X-Original-URL` mit unzulässigen Zeichen** (500 des Outposts): führt zu 403 und einem Logeintrag; für die
  Pfade des Dashboards nicht zu erwarten.
