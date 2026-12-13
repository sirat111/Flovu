#!/usr/bin/env bash
# Erstellt den Türsteher der laufenden Fassung neu, etwa für den Notweg bei Dauerangriff auf die Betreiber-Anmeldung
# (ADR 0071 Nachtrag 2026-12-11, docs/betrieb-ernstfall.md Abschnitt 10). Umgebung wie deploy.sh
# (FLOVU_DEPLOY_STATE_DIR, FLOVU_DEPLOY_ENV_FILE, wahlweise FLOVU_DEPLOY_WAIT_SECONDS).
#
#   bash deploy/server/recreate-proxy.sh
#
# Erst die Erlaubnisliste FLOVU_OPERATOR_ALLOW in server.env, die Compose-Konfiguration und den Wert, den Compose dem
# Türsteher gäbe (gleich dem geprüften, ohne Zeile die Vorgabe), prüfen, dann nur den
# Türsteher neu erstellen und das Lebenszeichen der Restaurants durch ihn abfragen. Das Neuerstellen trennt alle
# Restaurants für einige Sekunden. Holt, sichert, baut nichts um und ändert keine Zustandsdatei. Zeigt nie einen Wert
# aus server.env.
set -euo pipefail

here="${BASH_SOURCE[0]%/*}"
[[ "$here" == "${BASH_SOURCE[0]}" ]] && here=.
# shellcheck source=lib.sh
source "$here/lib.sh"

[[ $# -eq 0 ]] || die 'Aufruf: recreate-proxy.sh (ohne Argumente).'

load_settings
take_lock
check_legacy_names

current="$STATE_DIR/release.env"
[[ -f "$current" ]] || die 'release.env fehlt im Zustandsordner; es läuft keine Fassung.'
read_release "$current" CUR || die "release.env ungültig: $RELEASE_PROBLEM."
check_operator_allow
check_compose_config "$current"
check_operator_allow_compose "$current"

guide='docs/betrieb-ernstfall.md, Abschnitt 10'
say_operator_allow_state
say 'Erstelle den Türsteher neu; die Restaurants sind einige Sekunden getrennt.'
dc "$current" up -d --no-deps --force-recreate proxy >/dev/null 2>&1 ||
  die "Türsteher nicht neu erstellt. Rückweg: Zeile FLOVU_OPERATOR_ALLOW aus server.env löschen und diesen Befehl noch einmal ($guide)."
healthy "$current" ||
  die "Die Restaurants antworten nicht durch den neuen Türsteher. Rückweg: Zeile FLOVU_OPERATOR_ALLOW aus server.env löschen und diesen Befehl noch einmal; bleibt es stumm, Jarvis Bescheid sagen ($guide)."

say "Fertig: Türsteher neu, app=$CUR_APP antwortet durch ihn."
if ((OPERATOR_ALLOW_ENTRIES > 0)); then
  say 'Jetzt den Betreiber-Namen von einem anderen Anschluss aus abfragen: Ablehnung (403) erwartet. 200 heißt: Notweg wirkt nicht — anhalten und Rückweg.'
fi
