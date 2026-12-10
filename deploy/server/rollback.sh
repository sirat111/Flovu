#!/usr/bin/env bash
# Rollt auf die vorige Fassung zurück (ADR 0064 Abschnitt 6): startet release.previous.env, wartet auf
# gesund, prüft das Lebenszeichen durch den Türsteher und tauscht dann release.env und
# release.previous.env. Umgebung wie deploy.sh (FLOVU_DEPLOY_STATE_DIR, FLOVU_DEPLOY_ENV_FILE, wahlweise
# FLOVU_DEPLOY_WAIT_SECONDS).
#
#   deploy/server/rollback.sh
#
# Holt, sichert und baut nichts um und spielt nie die Datenbank zurück. Wurden seit der vorigen Fassung
# Migrationen angewandt, warnt er mit ihrer Zahl: Die vorige Fassung läuft dann auf der umgebauten
# Datenbank, was nur trägt, weil Umbauten nur hinzufügen. Wird die vorige Fassung nicht gesund, startet er
# die bisherige wieder und lässt die Zustandsdateien, wie sie waren.
set -euo pipefail

here="${BASH_SOURCE[0]%/*}"
[[ "$here" == "${BASH_SOURCE[0]}" ]] && here=.
# shellcheck source=lib.sh
source "$here/lib.sh"

[[ $# -eq 0 ]] || die 'Aufruf: rollback.sh (ohne Argumente).'

load_settings
take_lock
check_legacy_names

current="$STATE_DIR/release.env"
previous="$STATE_DIR/release.previous.env"
[[ -f "$previous" ]] || die 'Keine vorige Fassung im Zustandsordner; nichts zurückzurollen.'
read_release "$previous" PREV || die "release.previous.env ungültig: $RELEASE_PROBLEM."
[[ -f "$current" ]] || die 'release.env fehlt im Zustandsordner.'
read_release "$current" CUR || die "release.env ungültig: $RELEASE_PROBLEM."
# Fehlt eine Pflicht-Einstellung der Aufstellung (etwa FLOVU_OPERATOR_HOST), scheitert jeder Compose-Aufruf;
# das soll mit ihrem Namen auffallen, nicht als „vorige Fassung nicht gesund“. Zugang und Schlüssel des
# Betreiber-Bereichs prüft der Rückroll nicht: Eine vorige Fassung braucht sie nicht unbedingt.
check_compose_config "$previous"

say "Laufende Fassung: app=$CUR_APP ops=$CUR_OPS backup=$CUR_BACKUP"
say "Zurück auf: app=$PREV_APP ops=$PREV_OPS backup=$PREV_BACKUP"
migrations_since "$PREV_APP" "$PREV_OPS" "$PREV_BACKUP"
if ((SINCE_UNKNOWN)); then
  warn "Seit der vorigen Fassung mindestens $SINCE Migration(en) angewandt, bei einem Lauf ist die Zahl unbekannt. Datenbank könnte umgebaut sein; die vorige Fassung muss damit laufen — Umbauten sind nur hinzufügend."
elif ((SINCE > 0)); then
  warn "Seit der vorigen Fassung $SINCE Migration(en) angewandt. Datenbank bleibt umgebaut; die vorige Fassung muss damit laufen — Umbauten sind nur hinzufügend."
fi

if ! start_release "$previous"; then
  log_line rollback fehler "$PREV_APP" "$PREV_OPS" "$PREV_BACKUP" 0
  warn 'Vorige Fassung nicht gesund oder ohne Lebenszeichen; starte die bisherige wieder.'
  if start_release "$current"; then
    die "Rückroll gescheitert; bisherige Fassung app=$CUR_APP läuft wieder."
  fi
  die 'Rückroll gescheitert, bisherige Fassung auch nicht gesund. Einzelheiten: docker compose ps, docker compose logs app.'
fi

write_release "$current" "$PREV_APP" "$PREV_OPS" "$PREV_BACKUP"
write_release "$previous" "$CUR_APP" "$CUR_OPS" "$CUR_BACKUP"
log_line rollback ok "$PREV_APP" "$PREV_OPS" "$PREV_BACKUP" 0
say "Fertig: app=$PREV_APP läuft und antwortet durch den Türsteher."
