# Proposal

## Why

Die Organisation Krinke-IT-Consulting hat im Dezember 2026 rund 91 % der 2.000 inkludierten Actions-Minuten für private Repos verbraucht (Stand 21.12.). Der größte Hebel ist der zentrale Build-Check: Er startet je erkanntem Teil einen eigenen Job, und GitHub rechnet jeden Job auf volle Minuten auf. Ein typischer Lauf in `app-remarkable-vaultsync` hat 9 Jobs, rund 5 Minuten reine Rechenzeit und 10 abgerechnete Minuten. Der Großteil der Läufe sind Renovate-PRs, die nur ein einziges Projekt im Repo berühren, aber trotzdem alle Teile prüfen.

Da alle angebundenen Repos denselben Workflow über `v1` nutzen, wirkt eine Änderung hier in allen Repos zugleich.

## What Changes

- **Änderungsbezogene Prüfung bei Pull Requests:** Bei `pull_request` prüft der Build-Check nur die Teile, die der PR berührt. Liegt eine geänderte Datei außerhalb aller erkannten Projektverzeichnisse (z. B. Workflows, Root-Konfiguration), oder lässt sich die Änderungsliste nicht bestimmen, prüft er wie bisher alles. Bei Push, `workflow_dispatch` und anderen Ereignissen prüft er immer alles.
- **Neue optionale Eingabe `scope`** mit `changed` (Vorgabe) und `all`, damit ein Repo die Auswahl abschalten kann.
- **Docker-Teile folgen ihrem Build-Kontext:** Ein Dockerfile gilt als betroffen, sobald sich eine Datei in seinem Build-Kontext ändert, nicht nur in seinem eigenen Verzeichnis. Den Kontext bestimmt dafür schon die Erkennung.
- **Compose-Prüfung im Erkennungs-Job:** `docker compose config` läuft im Job `Erkennung` statt in je einem eigenen Job pro Compose-Datei. Ein Fehler lässt den Check weiterhin fehlschlagen und nennt die Datei.
- **Nachvollziehbarkeit:** Die Lauf-Zusammenfassung nennt den Auswahlmodus, die geprüften und die übersprungenen Teile mit Grund.
- Keine **BREAKING**-Änderung: Aufrufe ohne Eingaben funktionieren weiter. Veröffentlichung als kompatible Version unter `v1`.

Nicht Teil dieses Changes:

- Eigene (self-hosted) Runner.
- Die Workflows `plan.yml` und `apply.yml` von kit-platform.
- Ein Modus, der alle Teile in einem einzigen Job prüft.
- Änderungen an den Auslösern der Aufruf-Vorlage (PR und Push bleiben).

## Capabilities

### New Capabilities

(keine)

### Modified Capabilities

- `build-check`: neue Eingabe `scope`; Auswahl der geprüften Teile bei Pull Requests; Compose-Dateien werden im Erkennungs-Job geprüft und nicht mehr als eigener Job benannt; die Zusammenfassung weist übersprungene Teile aus.

## Impact

- `.github/workflows/build-check.yml`: Job `detect` (Änderungsliste, Auswahl, Build-Kontext, Compose-Prüfung), Job `docker` (Kontext aus der Erkennung), Job `compose` entfällt.
- `.github/workflows/test-build-check.yml` und `tests/build-check/`: Tests für die Auswahl.
- `templates/build-check-caller.yml`: optionaler Hinweis auf `scope`.
- `feature-documentation/build-check.md`, `PROGRESS.md`.
- Alle aufrufenden Repos beider Owner bekommen die neue Version über Renovate-PRs, die den gepinnten Digest anheben.
- Erwartete Wirkung: Renovate-PRs, die ein Projekt berühren, laufen mit 2 bis 3 statt bis zu 10 abgerechneten Minuten (Schätzung am Beispiel vaultsync).
