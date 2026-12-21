# Selbsttest der Auswahl

Prüft die Auswahl der Teile im Job `Erkennung` von `.github/workflows/build-check.yml` ohne echten PR.
`run.sh` zieht den `run`-Block des Schritts „Prüfbare Teile erkennen“ (id `detect`) per `yq` aus dem
Workflow und führt ihn in `repo/` mit vorgegebenen Änderungslisten aus. Geprüft wird also genau die
ausgelieferte Fassung.

`repo/` ist ein Beispiel-Monorepo: Node in `web` und `plugin`, Python in `server`, Go in `device`,
`apps/api/Dockerfile` mit der Repo-Wurzel als Build-Kontext, zwei Compose-Dateien in `deploy/`.
Die Dateien enthalten nur, was die Erkennung braucht; gebaut wird nichts.

Lokal: `bash tests/build-check/selection/run.sh` (braucht bash ≥ 4, `jq` und `yq` v4).
In CI läuft es als Job `Auswahl` in `test-build-check.yml`.
