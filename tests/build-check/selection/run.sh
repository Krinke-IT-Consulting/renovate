#!/usr/bin/env bash
# Selbsttest der Auswahl im Build-Check (siehe README.md in diesem Ordner).
set -euo pipefail

if [ "${BASH_VERSINFO[0]}" -lt 4 ]; then
  echo "run.sh braucht bash >= 4 (gefunden: $BASH_VERSION)." >&2
  exit 2
fi
for tool in jq yq; do
  command -v "$tool" >/dev/null || {
    echo "run.sh braucht $tool." >&2
    exit 2
  }
done

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
workflow="$root/.github/workflows/build-check.yml"
repo="$here/repo"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

script="$work/detect.sh"
yq '.jobs.detect.steps[] | select(.id == "detect") | .run' "$workflow" >"$script"
if ! grep -q 'scope' "$script"; then
  echo "Schritt 'detect' nicht gefunden oder ohne scope-Logik in $workflow." >&2
  exit 2
fi

fails=0
cases=0

# run_case <name> <event> <scope> <changes|-|ERROR:text> ; Änderungen als Zeilen, '-' = keine Liste
run_case() {
  local name="$1" event="$2" scope="$3" changes="$4"
  out="$work/$name.out"
  summary="$work/$name.md"
  log="$work/$name.log"
  : >"$out"
  : >"$summary"
  local changed_file="" change_error=""
  case "$changes" in
    -) ;;
    ERROR:*) change_error="${changes#ERROR:}" ;;
    *)
      changed_file="$work/$name.changes"
      printf '%s' "$changes" >"$changed_file"
      ;;
  esac
  status=0
  (
    cd "$repo"
    env -i PATH="$PATH" HOME="${HOME:-/tmp}" \
      WORKDIR=. EXCLUDE_PATHS= ECOSYSTEMS="${ecos:-}" DOCKER_CONTEXT=auto \
      SCOPE="$scope" EVENT="$event" CHANGED_FILES="$changed_file" CHANGE_ERROR="$change_error" \
      GITHUB_OUTPUT="$out" GITHUB_STEP_SUMMARY="$summary" \
      bash "$script"
  ) >"$log" 2>&1 || status=$?
  cases=$((cases + 1))
}

# Ausgewählte Verzeichnisse je kind, kommasepariert und sortiert
dirs_of() {
  local line
  line="$(grep "^matrix_$1=" "$out" | head -n1)"
  jq -r '[.include[].dir] | sort | join(",")' <<<"${line#*=}"
}

fail() {
  echo "  FEHLER [$name]: $*"
  fails=$((fails + 1))
}

expect_ok() {
  [ "$status" -eq 0 ] || {
    fail "Exit $status statt 0"
    sed 's/^/    | /' "$log"
  }
}

# expect_dirs <kind> <erwartete dirs>
expect_dirs() {
  local got
  got="$(dirs_of "$1")"
  [ "$got" = "$2" ] || fail "$1: erwartet '$2', erhalten '$got'"
  local has
  has="$(grep "^has_$1=" "$out" | cut -d= -f2)"
  local want=true
  [ -n "$2" ] || want=false
  [ "$has" = "$want" ] || fail "has_$1: erwartet $want, erhalten $has"
}

expect_all() {
  expect_dirs node "plugin,web"
  expect_dirs python "server"
  expect_dirs go "device"
  expect_dirs docker "apps/api"
}

expect_summary() {
  grep -qF -- "$1" "$summary" || fail "Zusammenfassung enthält nicht: $1"
}

echo "Selbsttest der Auswahl ($workflow)"

name=ein-projekt
run_case "$name" pull_request changed $'web/package-lock.json\n'
expect_ok
expect_dirs node "web"
expect_dirs python ""
expect_dirs go ""
# Der Kontext von apps/api ist die Repo-Wurzel und enthält damit auch web/.
expect_dirs docker "apps/api"
expect_summary "nur berührte Teile: 2 von 5 geprüft"
expect_summary "| python | \`server\` | uv | – | übersprungen (nicht berührt) |"
expect_summary "| node | \`web\` | npm | – | geprüft |"

name=zwei-projekte
run_case "$name" pull_request changed $'web/package.json\nserver/uv.lock\n'
expect_ok
expect_dirs node "web"
expect_dirs python "server"
expect_dirs go ""
expect_dirs docker "apps/api"

name=dockerfile-verzeichnis
run_case "$name" pull_request changed $'apps/api/Dockerfile\n'
expect_ok
expect_dirs node ""
expect_dirs python ""
expect_dirs go ""
expect_dirs docker "apps/api"

name=docker-wurzel-kontext
# packages/shared liegt nur im Wurzel-Kontext von apps/api: Docker wird geprüft, und weil
# Wurzel-Teile keine Zuordnung begründen, greift der Rückfall auf alles.
run_case "$name" pull_request changed $'packages/shared/index.ts\n'
expect_ok
expect_all
expect_summary "keinem Teil zugeordnet"
expect_summary "\`.\` (COPY/ADD-Quellen dort gefunden)"

name=workflow-datei
run_case "$name" pull_request changed $'.github/workflows/build-check.yml\n'
expect_ok
expect_all
expect_summary "vollständige Prüfung (Datei \`.github/workflows/build-check.yml\` keinem Teil zugeordnet)"

name=gemischt
run_case "$name" pull_request changed $'web/package.json\nREADME.md\n'
expect_ok
expect_all

name=leere-liste
run_case "$name" pull_request changed ""
expect_ok
expect_all
expect_summary "vollständige Prüfung (Änderungsliste leer)"

name=diff-fehlgeschlagen
run_case "$name" pull_request changed "ERROR:Vergleich mit dem Basis-Commit fehlgeschlagen"
expect_ok
expect_all
expect_summary "Änderungsliste nicht bestimmbar: Vergleich mit dem Basis-Commit fehlgeschlagen"

name=liste-fehlt
run_case "$name" pull_request changed -
expect_ok
expect_all
expect_summary "vollständige Prüfung (Änderungsliste nicht bestimmbar)"

name=scope-all
run_case "$name" pull_request all $'web/package-lock.json\n'
expect_ok
expect_all
expect_summary "Auswahl: \`all\` · vollständige Prüfung (scope: all)"

name=push
run_case "$name" push changed -
expect_ok
expect_all
expect_summary "vollständige Prüfung (Ereignis push, kein Pull Request)"

name=nur-node
# Fehlende Ökosysteme (leere Zwischendateien) dürfen die Zusammenfassung nicht abbrechen.
ecos=node run_case "$name" pull_request changed $'web/package-lock.json\n'
expect_ok
expect_dirs node "web"
expect_dirs python ""
expect_dirs docker ""
expect_summary "| node | \`plugin\` | npm | – | übersprungen (nicht berührt) |"

name=scope-ungueltig
run_case "$name" pull_request some $'web/package.json\n'
[ "$status" -eq 1 ] || fail "Exit $status statt 1"
grep -qF "erlaubt: changed, all" "$log" || fail "Meldung nennt die erlaubten Werte nicht"

name=compose
run_case "$name" pull_request changed $'web/package.json\n'
expect_ok
compose="$(grep '^compose=' "$out" | cut -d= -f2-)"
got="$(jq -r '[.[] | "\(.dir):\(.files)"] | sort | join(" ")' <<<"$compose")"
[ "$got" = "deploy:compose.dev.yaml deploy:compose.yaml" ] || fail "compose: erhalten '$got'"
grep -q '^matrix_compose=' "$out" && fail "matrix_compose darf es nicht mehr geben"
expect_summary "| compose | \`deploy\` | compose.yaml | – | geprüft (im Job Erkennung) |"
docker_ctx="$(grep '^matrix_docker=' "$out" | cut -d= -f2- | jq -r '.include[0].context')"
[ "$docker_ctx" = "." ] || fail "Docker-Kontext von apps/api: erwartet '.', erhalten '$docker_ctx'"

if [ "$fails" -gt 0 ]; then
  echo "$fails Fehler in $cases Fällen."
  exit 1
fi
echo "Alle $cases Fälle bestanden."
