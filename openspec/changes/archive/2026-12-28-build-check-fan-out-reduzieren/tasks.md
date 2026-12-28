# Tasks

## 1. Änderungsliste bestimmen

- [x] 1.1 Eingabe `scope` (`changed` | `all`, Vorgabe `changed`) in `build-check.yml` ergänzen und in `detect` validieren; prüfen: ein lokaler Lauf des Erkennungsskripts mit `SCOPE=some` endet mit Exit 1 und nennt die erlaubten Werte
- [x] 1.2 Checkout in `detect` auf `fetch-depth: 2` stellen und Schritt „Änderungen bestimmen“ ergänzen (Ereignis, Scope und Eingaben nur über `env:`; `git diff --name-only --no-renames HEAD^1 HEAD` nach `$RUNNER_TEMP/changed-files.txt`; sonst Grund für vollständige Prüfung); prüfen: `actionlint` ohne Befund, und ein Test-PR in diesem Repo zeigt die Liste im Log

## 2. Auswahl und Docker-Kontext in der Erkennung

- [x] 2.1 Logik „Build-Kontext bestimmen“ aus dem Job `docker` unverändert nach `detect` verschieben und als Feld `context` in die Docker-Matrix schreiben; Job `docker` nutzt das Feld; prüfen: Fixtures `docker` und `docker-root` in `test-build-check.yml` bauen weiter mit demselben Kontext wie vorher
- [x] 2.2 Auswahl im Schritt „Prüfbare Teile erkennen“ umsetzen (Präfix-Vergleich auf Repo-Wurzel-Pfade, Docker über `context`, Rückfall bei nicht zuordenbarer Datei, leerer oder fehlender Liste; `has_<kind>=false` bei leerer Auswahl); prüfen: Tests aus 2.4 grün
- [x] 2.3 Zusammenfassung der Erkennung um Auswahlmodus, Rückfallgrund und Spalte „geprüft / übersprungen“ je Teil erweitern; prüfen: Test-PR zeigt die Tabelle mit übersprungenen Teilen
- [x] 2.4 Selbsttest der Auswahl anlegen: Beispiel-Monorepo `tests/build-check/selection/repo/` (Node in `web` und `plugin`, Python in `server`, Go in `device`, `apps/api/Dockerfile` mit Wurzel-Kontext, `deploy/compose.yaml`), `tests/build-check/selection/run.sh` extrahiert den `run`-Block per `yq` und prüft die Szenarien der Spec (ein Projekt, Docker-Wurzel-Kontext, Workflow-Datei, leere Liste, Diff fehlgeschlagen, `scope: all`, Push); prüfen: `bash tests/build-check/selection/run.sh` lokal grün, und ein absichtlich falscher Erwartungswert lässt ihn fehlschlagen
- [x] 2.5 Den Selbsttest der Auswahl als Job in `test-build-check.yml` mit denselben `paths` (plus `tests/build-check/selection/**`) einbinden; prüfen: der Job erscheint im PR und ist grün

## 3. Compose-Prüfung in die Erkennung

- [x] 3.1 `docker compose config --no-interpolate --quiet` je erkannter Compose-Datei (mit Overrides) in `detect` ausführen, Fehler sammeln, je Datei eine `::error file=…::`-Annotation, am Ende Exit 1; prüfen: Fixture `compose` bleibt grün, eine absichtlich ungültige Compose-Datei unter `tests/build-check/negative/` lässt `Erkennung` fehlschlagen und nennt die Datei (Negativfall von Hand nach `tests/build-check/negative/README.md`)
- [x] 3.2 Job `compose` sowie die Ausgaben `matrix_compose` und `has_compose` entfernen; prüfen: `actionlint` ohne Befund, und `build-check-self.yml` meldet keine Compose-Jobs mehr, aber eine Compose-Zeile in der Zusammenfassung der Erkennung

## 4. Dokumentation

- [x] 4.1 `feature-documentation/build-check.md` nachziehen (Eingabe `scope`, Auswahlregeln mit Rückfall, Docker-Kontext in der Erkennung, Compose im Job `Erkennung`, Risiko Nachbarabhängigkeiten und wann `scope: all` sinnvoll ist); prüfen: Job-Tabelle und Eingabe-Tabelle stimmen mit `build-check.yml` überein
- [x] 4.2 `templates/build-check-caller.yml` um einen auskommentierten Hinweis auf `scope: all` ergänzen und `PROGRESS.md` aktualisieren; prüfen: die Vorlage ist weiter gültiges YAML (`yq . templates/build-check-caller.yml`)

## 5. Integration und Veröffentlichung

- [x] 5.1 End-to-End in diesem Repo: ein PR, der nur `dashboard/package.json` ändert, prüft nur den Node-Teil `dashboard` (und betroffene Docker-Teile); ein PR, der eine Workflow-Datei ändert, prüft alles; prüfen: Job-Liste beider Läufe im PR
- [x] 5.2 Nach Merge und mit Freigabe des Betreibers: Tag `v1.<n>.0` setzen und `v1` verschieben; prüfen: `git ls-remote --tags origin v1` zeigt den neuen Commit

## Workflow follow-up

- Erledigt am 2026-12-28: abgerechnete Minuten verglichen. Die Aufrufer pinnen den Build-Check per Digest; `v1.2.1` kam erst mit dem Renovate-Digest-PR am 2026-12-26 in den Repos an (`app-remarkable-vaultsync`, `app-obsidian-sync`, `aws-infrastructure` stehen jetzt alle auf `db88632`). In `app-remarkable-vaultsync` kosteten dieselben fünf Renovate-Sicherheits-PRs (pypdf, pillow, certifi, pyasn1, opentelemetry-api) vorher je 11 bis 13 abgerechnete Minuten bei 9 Jobs, mit der neuen Version je 5 Minuten bei 3 Jobs (`Erkennung`, `python · server`, `docker · server`). PRs, die Dateien außerhalb aller Teile ändern (etwa `PROGRESS.md` oder `openspec/`), prüfen weiter alles, wie in der Spec vorgesehen.
- Archiviert am 2026-12-28 (`/opsx:archive`).
