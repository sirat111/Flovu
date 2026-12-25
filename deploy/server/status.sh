#!/usr/bin/env bash
# Zeigt, welche Fassung auf dem Server läuft und seit wann (ADR 0064 Abschnitt 6). Nur lesend: keine Sperre, kein
# Docker, keine Datei wird angelegt oder geändert. Umgebung: FLOVU_DEPLOY_STATE_DIR (Zustandsordner wie bei deploy.sh).
#
#   deploy/server/status.sh
#
# Liest release.env, release.previous.env und deploy.log und zeigt nur Images, Zeiten und Zahlen, nie einen Pfad. Die
# letzte Zeile ist die Stand-Zeile der letzten erfolgreichen Zeile in deploy.log, genau so, wie deploy.sh und rollback.sh
# sie am Ende ausgeben. Ende 0: Stand stimmig oder noch keine Auslieferung. Ende 1: Zustandsdateien unlesbar oder
# widersprüchlich; die WARNUNG nennt, was. Liegt die Merkdatei eines nicht abgeschlossenen Wechsels da, ist die letzte
# Zeile `Stand: offen …`, ebenfalls mit Ende 1.
set -euo pipefail

here="${BASH_SOURCE[0]%/*}"
[[ "$here" == "${BASH_SOURCE[0]}" ]] && here=.
# shellcheck source=lib.sh
source "$here/lib.sh"

[[ $# -eq 0 ]] || die 'Aufruf: status.sh (ohne Argumente).'
STATE_DIR="${FLOVU_DEPLOY_STATE_DIR:-}"
[[ -n "$STATE_DIR" && -d "$STATE_DIR" ]] || die 'FLOVU_DEPLOY_STATE_DIR fehlt oder ist kein Ordner.'

current="$STATE_DIR/release.env"
previous="$STATE_DIR/release.previous.env"
log="$STATE_DIR/deploy.log"
switching="$STATE_DIR/release.switching"
problem=0

if [[ -e "$switching" ]]; then
  warn 'Ein Wechsel der Fassung läuft gerade oder brach ab; welche läuft, ist offen. Läuft gerade kein Wechsel: nicht zurückrollen; Jarvis Bescheid sagen.'
  if [[ -e "$current" ]] && read_release "$current" CUR; then
    printf 'Zuletzt eingetragen in release.env: app=%s ops=%s backup=%s\n' "$CUR_APP" "$CUR_OPS" "$CUR_BACKUP"
  fi
  line=''
  [[ -f "$switching" && -r "$switching" ]] && { IFS= read -r line <"$switching" || true; }
  open_state_line "$line"
  exit 1
fi

# Nur Zeilen in der Form von log_line zählen; die letzte erfolgreiche und die letzte überhaupt.
last_ok=''
last_run=''
if [[ -e "$log" ]]; then
  [[ -f "$log" && -r "$log" ]] || die 'deploy.log im Zustandsordner nicht lesbar.'
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ "$line" =~ $LOG_LINE_PATTERN ]] || continue
    last_run="$line"
    [[ "${BASH_REMATCH[3]}" == ok ]] && last_ok="$line"
  done <"$log"
fi

if [[ ! -e "$current" && -z "$last_ok" ]]; then
  printf '%s\n' 'Noch keine Auslieferung auf diesem Server: release.env fehlt, und deploy.log hat keine erfolgreiche Zeile.'
  [[ -z "$last_run" ]] || printf 'Gescheiterter Lauf in deploy.log: %s\n' "$last_run"
  exit 0
fi

if [[ -e "$current" ]]; then
  read_release "$current" CUR || die "release.env ungültig: $RELEASE_PROBLEM."
  printf 'Laufende Fassung laut release.env: app=%s ops=%s backup=%s\n' "$CUR_APP" "$CUR_OPS" "$CUR_BACKUP"
else
  warn 'release.env fehlt, obwohl deploy.log eine erfolgreiche Zeile hat.'
  problem=1
fi
if [[ ! -e "$previous" ]]; then
  printf '%s\n' 'Vorige Fassung für den Rückweg: keine (release.previous.env fehlt).'
elif read_release "$previous" PREV; then
  printf 'Vorige Fassung für den Rückweg laut release.previous.env: app=%s ops=%s backup=%s\n' \
    "$PREV_APP" "$PREV_OPS" "$PREV_BACKUP"
else
  warn "release.previous.env ungültig: $RELEASE_PROBLEM."
  problem=1
fi

if [[ -z "$last_ok" ]]; then
  warn 'deploy.log hat keine erfolgreiche Zeile, obwohl release.env eine Fassung nennt.'
  exit 1
fi
printf 'Letzte erfolgreiche Zeile in deploy.log: %s\n' "$last_ok"
[[ "$last_run" == "$last_ok" ]] || printf 'Danach gescheitert (deploy.log): %s\n' "$last_run"

[[ "$last_ok" =~ $LOG_LINE_PATTERN ]]
kind="${BASH_REMATCH[2]}"
time="${BASH_REMATCH[1]}"
ok_images=("${BASH_REMATCH[4]}" "${BASH_REMATCH[5]}" "${BASH_REMATCH[6]}")
if [[ -e "$current" && "${ok_images[*]}" != "$CUR_APP $CUR_OPS $CUR_BACKUP" ]]; then
  warn 'release.env und die letzte erfolgreiche Zeile in deploy.log nennen verschiedene Fassungen. Verbindlich für den nächsten Start ist release.env; Jarvis Bescheid sagen.'
  problem=1
fi
state_line "$kind" "$time" "${ok_images[@]}"
exit "$problem"
