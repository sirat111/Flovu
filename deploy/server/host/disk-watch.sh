#!/usr/bin/env bash
# Plattenwarnung des Servers: meldet die höchste Belegung (Blöcke oder Inodes) der echten Dateisysteme an
# eine eigene Prüfung beim Wächter. Unter der Schwelle an die Erfolgs-Adresse, ab der Schwelle oder wenn df
# nichts liefert an die Fehler-Adresse; bleibt die Meldung aus, alarmiert der Wächter selbst. Läuft stündlich als Betriebs-Nutzer (flovu-disk-watch.timer),
# eingerichtet von setup-host.sh als /usr/local/bin/flovu-disk-watch.
#
#   disk-watch.sh [einstellungsdatei]      Vorgabe /srv/flovu/secrets/disk-watch.env
#
# Einstellungsdatei: eine Zuweisung NAME=Wert je Zeile, Kommentare mit #; sie wird nur gelesen, nie als
# Skript ausgeführt. Unbekannte Namen brechen ab, damit ein Tippfehler nicht still die Vorgabe gelten lässt.
#   FLOVU_DISK_WATCH_URL, FLOVU_DISK_WATCH_FAIL_URL   Melde-Adressen, beide Pflicht, nur https
#   FLOVU_DISK_WATCH_MAX_PERCENT                      Schwelle, Ganzzahl 1–99, Vorgabe 85
#
# Die Adressen sind Geheimnisse: curl bekommt sie über stdin (`--config -`), nie in der Befehlszeile, und
# keine Ausgabe nennt sie; was curl schreibt und was der Wächter antwortet, erscheint nie. Die Meldung trägt
# nur Belegung, Art (block oder inode) und Schwelle (ADR 0060): keine Pfade, keine Geräte, keinen
# Rechnernamen. Ausgabe nur feste Zeilen.
set -euo pipefail

settings="${1:-/srv/flovu/secrets/disk-watch.env}"
# Pseudo- und Nur-Lese-Dateisysteme: im Speicher, aus Images oder immer voll (Snaps, CD-Abbilder).
skipped=' tmpfs devtmpfs overlay squashfs ramfs efivarfs iso9660 udf nsfs proc sysfs cgroup cgroup2 autofs '

stop() {
  echo "PLATTENWARNUNG ABBRUCH: $1 Nichts gemeldet."
  exit 1
}

[[ -f "$settings" && -r "$settings" ]] || stop "Einstellungsdatei fehlt oder ist nicht lesbar."
ok_url=''
fail_url=''
max=''
while IFS= read -r line || [[ -n "$line" ]]; do
  # Eine über die Zwischenablage von Windows gefüllte Datei trägt \r am Zeilenende.
  line="${line%$'\r'}"
  [[ "$line" =~ ^[[:space:]]*(#.*)?$ ]] && continue
  [[ "$line" =~ ^([A-Z][A-Z0-9_]*)=(.*)$ ]] || stop "Zeile ohne NAME=Wert in der Einstellungsdatei."
  case "${BASH_REMATCH[1]}" in
    FLOVU_DISK_WATCH_URL) ok_url="${BASH_REMATCH[2]}" ;;
    FLOVU_DISK_WATCH_FAIL_URL) fail_url="${BASH_REMATCH[2]}" ;;
    FLOVU_DISK_WATCH_MAX_PERCENT) max="${BASH_REMATCH[2]}" ;;
    # Alte Schreibweise (ADR 0063): mit neuem Namen ablehnen, nie mit dem Wert.
    FLUVO_*) stop "Alter Name ${BASH_REMATCH[1]}, heißt jetzt FLOVU_${BASH_REMATCH[1]#FLUVO_}." ;;
    *) stop "Unbekannter Name ${BASH_REMATCH[1]} in der Einstellungsdatei." ;;
  esac
done <"$settings"

# Nur Zeichen, die in der Konfiguration für curl zwischen Anführungszeichen nichts anderes bedeuten können.
https_url='^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/[A-Za-z0-9._~%+/-]*)?$'
[[ "$ok_url" =~ $https_url ]] || stop "FLOVU_DISK_WATCH_URL fehlt oder ist keine https-Adresse."
[[ "$fail_url" =~ $https_url ]] || stop "FLOVU_DISK_WATCH_FAIL_URL fehlt oder ist keine https-Adresse."
[[ "$ok_url" != "$fail_url" ]] || stop "Erfolgs- und Fehler-Adresse sind gleich."
[[ -n "$max" ]] || max=85
[[ "$max" =~ ^[1-9][0-9]?$ ]] || stop "FLOVU_DISK_WATCH_MAX_PERCENT ist keine Ganzzahl von 1 bis 99."

# Kurzes Zeitlimit, zwei Wiederholungen, keine Umleitung, nur https. Angekommen ist nur ein 2xx mit genau „OK“ als
# Antwort: Der Wächter antwortet auch auf einen gelöschten Eintrag oder zu viele Rufe mit 200 und sagt es nur im Text
# (ADR 0060, Nachtrag 2026-12-24; dieselbe Regel wie apps/backup/src/watcher-answer.ts). Hinter der Antwort steht in
# einer eigenen Zeile der Status. head: Eine längere Antwort ist nie die Bestätigung und füllt so nicht den Speicher.
# Bei Ende 1 steht in `problem`, woran es lag.
report() {
  local reply status
  problem='Keine gültige Antwort vom Wächter.'
  reply="$(printf 'url = "%s"\ndata-binary = "%s"\n' "$1" "$2" |
    curl --silent --fail --write-out '\n%{http_code}' --proto '=https' \
      --connect-timeout 5 --max-time 10 --retry 2 --retry-delay 5 --retry-max-time 30 --retry-connrefused \
      --config - 2>/dev/null | head -c 256)" || return 1
  status="${reply##*$'\n'}"
  [[ "$status" =~ ^2[0-9][0-9]$ ]] || return 1
  problem='Der Wächter hat sie nicht gezählt: Eintrag gelöscht, falsche Adresse oder zu viele Rufe.'
  [[ "${reply%$'\n'*}" =~ ^[[:space:]]*OK[[:space:]]*$ ]]
}

# Höchste Belegung in Prozent über die echten Dateisysteme aus `df -P -T -l` (mit -i: Inodes). -1: echte
# Dateisysteme gelistet, aber keines mit Zahl (btrfs nennt für Inodes „-“); -2: df hing oder listete kein
# echtes Dateisystem. -P: eine Zeile je Dateisystem; -l: keine Netz-Dateisysteme. Die Ausgabe zählt auch bei
# Exit ≠ 0: GNU df endet so, wenn ein einzelner Einhängepunkt nicht lesbar ist, und listet die übrigen.
highest_of() {
  local table status=0 best=-1 listed=0 _header _device type _total _used _free capacity _mount
  table="$(timeout -k 5 20 df -P -T -l "$@" 2>/dev/null)" || status=$?
  if ((status == 124 || status == 137)); then
    echo -2
    return
  fi
  {
    read -r _header || true
    while read -r _device type _total _used _free capacity _mount; do
      [[ -n "$type" && "$skipped" != *" $type "* ]] || continue
      listed=$((listed + 1))
      [[ "$capacity" =~ ^([0-9]{1,3})%$ ]] || continue
      # 10#: eine führende Null hieße für Bash sonst Oktalzahl.
      if ((10#${BASH_REMATCH[1]} > best)); then best=$((10#${BASH_REMATCH[1]})); fi
    done
  } <<<"$table"
  if ((listed == 0)); then best=-2; fi
  echo "$best"
}

unknown() {
  report "$fail_url" "hoechster=unbekannt art=$1 schwelle=${max}%" ||
    stop "Belegung nicht lesbar ($1), und die Meldung an den Wächter scheiterte. $problem"
  echo "PLATTENWARNUNG: Belegung nicht lesbar ($1, Schwelle ${max} %), an die Fehler-Adresse gemeldet."
  exit 1
}

highest="$(highest_of)"
((highest >= 0)) || unknown block
# Inodes zählen dazu: Viele kleine Dateien füllen eine Platte, auf der noch Platz ist. Nennt kein echtes
# Dateisystem eine Inode-Zahl (btrfs), gelten die Blöcke allein; hing der Lauf oder lieferte er nichts, ist
# die Belegung unbekannt — sonst sähe eine Platte voller Inodes „in Ordnung“ aus.
kind=block
inodes="$(highest_of -i)"
((inodes != -2)) || unknown inode
if ((inodes > highest)); then
  highest="$inodes"
  kind=inode
fi

body="hoechster=${highest}% art=${kind} schwelle=${max}%"
if ((highest >= max)); then
  report "$fail_url" "$body" || stop "Meldung an den Wächter gescheitert (Füllstand ${highest} %). $problem"
  echo "PLATTENWARNUNG: höchste Belegung ${highest} % (${kind}), Schwelle ${max} %, an die Fehler-Adresse gemeldet."
else
  report "$ok_url" "$body" || stop "Meldung an den Wächter gescheitert (Füllstand ${highest} %). $problem"
  echo "Platte in Ordnung: höchste Belegung ${highest} % (${kind}), Schwelle ${max} %."
fi
