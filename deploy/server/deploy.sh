#!/usr/bin/env bash
# Bringt eine Fassung von fluvo auf den Server (ADR 0064 Abschnitt 6). Braucht nur Bash, Docker mit Compose,
# flock und /proc/swaps — kein Node, kein Programm aus sbin.
#
#   deploy/server/deploy.sh [--no-pull] [--allow-swap] <release-datei>
#
# Release-Datei: genau FLOVU_APP_IMAGE, FLOVU_OPS_IMAGE und FLOVU_BACKUP_IMAGE, je `<repo>@sha256:<64 hex>`,
# eine Zuweisung je Zeile, sonst nichts. Umgebung: FLOVU_DEPLOY_STATE_DIR (Zustandsordner, nur für den
# Betriebs-Nutzer), FLOVU_DEPLOY_ENV_FILE (Server-Umgebungsdatei für Compose), wahlweise
# FLOVU_DEPLOY_WAIT_SECONDS (Frist für Start und Lebenszeichen, Vorgabe 180).
#
# Ablauf; jeder Schritt bricht bei Fehler ab, bis zum Start läuft die bisherige Fassung unberührt weiter:
#   1. Vorprüfung: Sperre, Release-Datei, alte Einstellungsnamen, keine Auslagerung (swap), Compose-Konfiguration
#      (`config -q`; genannt werden nur fehlende Pflicht-Variablen), Name des Betreiber-Bereichs in der
#      Server-Umgebungsdatei und sein Zugang samt Schlüssel in app.env in gültiger Form (nur Feldnamen in der
#      Meldung), die Erlaubnisliste FLOVU_OPERATOR_ALLOW in server.env, falls gesetzt, als Liste von CIDR-Einträgen
#      (ADR 0071 Nachtrag 2026-12-11, Wert nie in der Meldung) und genau so, wie Compose sie dem Türsteher gäbe
#      (`config --format json proxy`; ohne Zeile die Vorgabe), pg_hba.conf im laufenden Datenbank-Container gleich der
#      ausgelieferten.
#   2. Images nach Digest holen (`--no-pull`: nur lokal vorhandene, für einen Wegwerf-Server).
#   3. Sichern mit dem Sicherungs-Image der neuen Fassung; zählt nur mit dem Ereignis `run_succeeded`,
#      beim ersten Deployment auch mit `run_skipped_empty` (Datenbank noch ohne Umbau).
#   4. Umbau (Migrationen) mit dem ops-Image der neuen Fassung; zählt nur mit der Zeile „Umbau fertig: N …“.
#      Fehlt sie, startet keine neue Fassung, und deploy.log nennt `migrations=unbekannt`. Fehlt eine Rolle,
#      die ein Rollen-Skript unter docker/postgres/init/ anlegt (etwa fluvo_operator, ADR 0069 A), bricht der
#      Umbau vor dem ersten Schritt ab und meldet „Abbruch: Rolle … fehlt …; nichts angewandt.“ (ebenso bei
#      unzulässigen Eigenschaften der Rolle); dann nennt deploy.log `migrations=0`.
#   5. Starten und auf gesund warten, dann das Lebenszeichen durch den Türsteher.
#   6. Scheitert 5: vorige Fassung wieder starten (beim ersten Deployment: neue Dienste anhalten), Exit ≠ 0.
#      Die Datenbank wird nie zurückgespielt; die Meldung nennt die Zahl der schon angewandten Migrationen.
#   7. Erfolg: release.env wird die neue Fassung, die bisherige wird release.previous.env. Danach liest der Befehl
#      die Startprobe des Betreiber-Zugangs aus dem Protokoll des Programms. Nimmt die Datenbank ihn nicht an oder
#      fehlt die Zeile, warnt er laut und endet mit „Fertig mit Warnung“, rollt aber nicht zurück: Die Restaurants
#      brauchen diesen Zugang nicht. Eine Zeile nennt den Stand der Erlaubnisliste (nicht gesetzt oder Zahl der Einträge).
#   8. Nach Erfolg aufräumen (clean_old_images in lib.sh): Es bleiben die laufende Fassung, die vorige und eine davor;
#      ältere eigene Images entfernt der Befehl ohne Zwang, Reihenfolge nur aus deploy.log. Scheitert das, endet er mit
#      „Fertig mit Warnung“, die neue Fassung bleibt. Letzte Zeile: `Stand: Auslieferung <Zeit> app=… ops=… backup=…`,
#      Zeit und Images wie in deploy.log (status.sh zeigt sie jederzeit).
# Jeder Lauf nach der Vorprüfung schreibt eine Zeile in deploy.log. Ein gescheiterter Lauf lässt
# release.env und release.previous.env, wie sie waren.
#
# `--allow-swap` übergeht eine aktive Auslagerung mit lauter Warnung — nur für einen Wegwerf-Server: Auf
# dem echten Server darf nichts Entschlüsseltes der Sicherungs-Probe auf die Platte (ADR 0064 Auflage 7).
set -euo pipefail

here="${BASH_SOURCE[0]%/*}"
[[ "$here" == "${BASH_SOURCE[0]}" ]] && here=.
# shellcheck source=lib.sh
source "$here/lib.sh"

usage='Aufruf: deploy.sh [--no-pull] [--allow-swap] <release-datei>'
pull=1
allow_swap=0
release_arg=''
for arg in "$@"; do
  case "$arg" in
    --no-pull) pull=0 ;;
    --allow-swap) allow_swap=1 ;;
    -*) die "Unbekannte Option. $usage" ;;
    *)
      [[ -z "$release_arg" ]] || die "Nur eine Release-Datei. $usage"
      release_arg="$arg"
      ;;
  esac
done
[[ -n "$release_arg" ]] || die "$usage"

# --- 1. Vorprüfung ------------------------------------------------------------------------------------

load_settings
take_lock
read_release "$release_arg" NEW || die "Release-Datei ungültig: $RELEASE_PROBLEM."
check_legacy_names

current="$STATE_DIR/release.env"
previous="$STATE_DIR/release.previous.env"
next="$STATE_DIR/release.next.env"
# Ohne gültige laufende Fassung gäbe es keinen Rückfall; das soll vor jedem Schritt auffallen.
if [[ -f "$current" ]]; then
  read_release "$current" CUR || die "release.env im Zustandsordner ungültig: $RELEASE_PROBLEM."
fi

# Die Sicherungs-Probe hält entschlüsselte Daten nur im Arbeitsspeicher; mit Auslagerung könnten sie auf
# die Platte geraten.
case "$(swap_state)" in
  aus) ;;
  an)
    ((allow_swap)) ||
      die 'Auslagerung (swap) ist aktiv. Erst abschalten (swapoff -a, Eintrag in /etc/fstab entfernen).'
    warn 'Auslagerung (swap) aktiv — übergangen wegen --allow-swap. Nur für einen Wegwerf-Server!'
    ;;
  *)
    ((allow_swap)) ||
      die 'Auslagerung (swap) nicht prüfbar: /proc/swaps fehlt, ist nicht lesbar oder hat eine unbekannte Form.'
    warn 'Auslagerung (swap) nicht prüfbar — übergangen wegen --allow-swap. Nur für einen Wegwerf-Server!'
    ;;
esac

# Erlaubnisliste des Betreiber-Namens in ihrer Form; hier statt in der Unter-Shell unten, weil die Abschlussausgabe die
# Zahl ihrer Einträge nennt.
check_operator_allow

# Compose liest die neue Fassung aus einer selbst geschriebenen Datei in fester Form, nie aus der
# übergebenen.
write_release "$next" "$NEW_APP" "$NEW_OPS" "$NEW_BACKUP"

# Was die neue Fassung zum Starten braucht, fällt hier auf statt nach Sicherung und Umbau: gültige
# Compose-Konfiguration, Name, Zugang und Schlüssel des Betreiber-Bereichs, die ausgelieferte pg_hba.conf in der
# laufenden Datenbank. Die Prüfungen laufen in einer Unter-Shell, damit ihr Abbruch die Datei `next` mitnimmt.
# Achtung: Links von `||` greift `set -e` in der Unter-Shell nicht — ein scheiternder Befehl liefe still weiter.
# Jeder Fehlerweg der Prüfungen muss deshalb ausdrücklich über `die` enden.
first=1
[[ -f "$current" ]] && first=0
(
  check_compose_config "$next"
  check_operator_settings
  check_operator_allow_compose "$next"
  check_running_hba "$next" "$first"
) || {
  rm -f -- "$next"
  exit 1
}
migrations=0

# Protokoll, Meldung, Ende. release.env und release.previous.env bleiben, wie sie waren.
fail() {
  rm -f -- "$next"
  log_failure deploy "$NEW_APP" "$NEW_OPS" "$NEW_BACKUP" "$migrations"
  die "$1"
}

say "Neue Fassung: app=$NEW_APP ops=$NEW_OPS backup=$NEW_BACKUP"
if [[ -f "$current" ]]; then
  say "Laufende Fassung: app=$CUR_APP ops=$CUR_OPS backup=$CUR_BACKUP"
else
  say 'Erstes Deployment: keine laufende Fassung.'
fi

# --- 2. Images holen ----------------------------------------------------------------------------------

if ((pull)); then
  # Alle Images der Aufstellung, auch Türsteher und Datenbank: Compose nennt sie mit Digest.
  dc "$next" --profile ops pull --quiet >/dev/null 2>&1 ||
    fail 'Images holen gescheitert; die laufende Fassung bleibt.'
  say 'Images geholt.'
else
  say 'Images nicht geholt (--no-pull): nur lokal vorhandene.'
fi

# --- 3. Sichern ---------------------------------------------------------------------------------------

# Von der Ausgabe zählen nur die Namen der Ereignisse und Schritte: Sie helfen bei der Fehlersuche und tragen
# keine Werte.
# Das Abschluss-Ereignis steht in BACKUP_RESULT (`run_succeeded`, `run_skipped_empty` oder leer).
backup_events() {
  local line events=''
  BACKUP_RESULT=''
  while IFS= read -r line; do
    if [[ "$line" =~ \"event\":\"([a-z_]{1,40})\" ]]; then
      events+=" ${BASH_REMATCH[1]}"
      case "${BASH_REMATCH[1]}" in run_succeeded | run_skipped_empty) BACKUP_RESULT="${BASH_REMATCH[1]}" ;; esac
    fi
    [[ "$line" =~ \"step\":\"([a-z_]{1,40})\" ]] && events+="(${BASH_REMATCH[1]})"
  done <<<"$1"
  BACKUP_EVENTS="${events:+ (Ereignisse:$events)}"
}

if ! backup_out="$(dc "$next" run --rm -T backup once 2>&1)"; then
  backup_events "$backup_out"
  fail "Sicherung gescheitert$BACKUP_EVENTS; nichts umgebaut, die laufende Fassung bleibt."
fi
# Exit 0 allein genügt nicht: Gesichert ist erst, was der Sicherungs-Container selbst als gelungen meldet.
backup_events "$backup_out"
case "$BACKUP_RESULT" in
  run_succeeded) say 'Sicherung fertig.' ;;
  run_skipped_empty)
    # Vor dem ersten Umbau gibt es nichts zu sichern. Nach einem Deployment hieße „leer“, dass die
    # Sicherung auf die falsche Datenbank schaut — dann wird nicht umgebaut.
    [[ ! -f "$current" ]] ||
      fail "Sicherung meldet leere Datenbank, obwohl schon ausgeliefert wurde$BACKUP_EVENTS; nichts umgebaut."
    say 'Sicherung: Datenbank noch ohne Umbau, nichts zu sichern (erstes Deployment).'
    ;;
  *) fail "Sicherung endete ohne Erfolgsmeldung$BACKUP_EVENTS; nichts umgebaut, die laufende Fassung bleibt." ;;
esac

# --- 4. Umbau -----------------------------------------------------------------------------------------

# Ausgewertet werden nur die festen Zeilen des Umbau-Läufers: „Umbau fertig: N …“ und „Abbruch: …“ (Klasse
# und SQLSTATE, nie Fehlertext). Alles andere — auch was Compose meldet — bleibt ungezeigt.
migrate_status=0
migrate_out="$(dc "$next" --profile ops run --rm -T ops node --import ./apps/api/demo/enable-ts.mjs \
  apps/api/ops/migrate.ts 2>&1)" || migrate_status=$?
abort_line='^Abbruch: .{1,200}$'
# Die Rollenprüfung läuft vor dem ersten Schritt (ADR 0069 A): Mit ihrer festen Zeile ist sicher nichts angewandt.
# Wie lang die Liste der Probleme ist, begrenzt nur abort_line.
role_line='^Abbruch: Rolle [a-z_]+(, [a-z_]+)* (fehlt|hat) .+; nichts angewandt\.'
counted=''
reasons=()
nothing_applied=0
while IFS= read -r line; do
  line="${line%$'\r'}"
  if [[ "$line" =~ ^Umbau\ fertig:\ ([0-9]{1,6})\ Migration ]]; then
    counted="${BASH_REMATCH[1]}"
  elif [[ "$line" =~ $abort_line ]]; then
    reasons+=("$line")
    [[ "$line" =~ $role_line ]] && nothing_applied=1
  fi
done <<<"$migrate_out"
for line in ${reasons[@]+"${reasons[@]}"}; do say "Umbau meldet: $line"; done
if ((migrate_status != 0 && nothing_applied)); then
  fail 'Umbau vor dem ersten Schritt abgebrochen (Rolle); nichts angewandt. Die laufende Fassung bleibt.'
fi
# Ohne feste Schlusszeile ist offen, ob und wie viel umgebaut wurde; dann startet keine neue Fassung, und
# das Protokoll sagt `unbekannt`, damit ein späterer Rückroll vor einer umgebauten Datenbank warnt.
if ((migrate_status != 0)); then
  migrations=unbekannt
  fail 'Umbau gescheitert; ob etwas angewandt wurde, ist unbekannt. Die laufende Fassung bleibt.'
fi
if [[ -z "$counted" ]]; then
  migrations=unbekannt
  fail 'Umbau endete ohne Zahl angewandter Migrationen (unbekannt); die laufende Fassung bleibt, keine neue gestartet.'
fi
migrations=$((10#$counted))
say "Umbau fertig: $migrations Migration(en) angewandt."

# --- 5. Starten und Lebenszeichen ---------------------------------------------------------------------

begin_switch deploy "$NEW_APP" "$NEW_OPS" "$NEW_BACKUP" ||
  fail 'Zustandsordner nicht beschreibbar (Platte voll?). Die laufende Fassung bleibt, keine neue gestartet.'
if start_release "$next"; then
  if [[ -f "$current" ]]; then
    cp -f -- "$current" "$previous.tmp"
    mv -f -- "$previous.tmp" "$previous"
  fi
  mv -f -- "$next" "$current"
  # Ohne diese Zeile fehlte Stand und Aufräumen ihre Quelle: Lässt sie sich nicht schreiben, endet der Lauf hier, und der
  # Wechsel bleibt offen.
  log_line deploy ok "$NEW_APP" "$NEW_OPS" "$NEW_BACKUP" "$migrations"
  end_switch
  operator_probe "$current"
  guide='docs/betrieb-betreiber-bereich.md'
  say_operator_allow_state
  to_check=''
  case "$OPERATOR_PROBE" in
    reachable)
      say 'Betreiber-Zugang zur Datenbank: angenommen.'
      ;;
    unreachable)
      to_check='Betreiber-Bereich'
      if [[ -n "$OPERATOR_SQLSTATE" ]]; then
        warn "Betreiber-Bereich: Die Datenbank nimmt den Betreiber-Zugang nicht an (SQLSTATE $OPERATOR_SQLSTATE). Die Restaurants laufen, der Betreiber-Bereich nicht ($guide)."
      else
        warn "Betreiber-Bereich: Die Datenbank antwortete nicht auf den Betreiber-Zugang. Die Restaurants laufen, der Betreiber-Bereich nicht ($guide)."
      fi
      ;;
    *)
      to_check='Betreiber-Bereich'
      warn "Betreiber-Bereich: Die Startprobe des Betreiber-Zugangs steht nicht im Protokoll des Programms; ob er geht, ist offen. Nachsehen: docker compose … logs app, Ereignis server.operator_db_reachable ($guide)."
      ;;
  esac
  # Erst jetzt, mit der neuen Fassung in release.env und ihrer Zeile in deploy.log; die vorige bleibt für den Rückweg.
  if ((first)); then
    clean_old_images "$NEW_APP" "$NEW_OPS" "$NEW_BACKUP"
  else
    clean_old_images "$NEW_APP" "$NEW_OPS" "$NEW_BACKUP" "$CUR_APP" "$CUR_OPS" "$CUR_BACKUP"
  fi
  if ((CLEANUP_WARNED)); then to_check="${to_check:+$to_check und }Aufräumen"; fi
  if [[ -z "$to_check" ]]; then
    say "Fertig: app=$NEW_APP läuft und antwortet durch den Türsteher; $migrations Migration(en) angewandt."
  else
    say "Fertig mit Warnung: app=$NEW_APP läuft und antwortet durch den Türsteher; $migrations Migration(en) angewandt. Kein Rückroll; $to_check prüfen (WARNUNG oben)."
  fi
  state_line deploy "$LOGGED_AT" "$NEW_APP" "$NEW_OPS" "$NEW_BACKUP"
  exit 0
fi

# --- 6. Rückfall --------------------------------------------------------------------------------------

kept="$migrations Migration(en) angewandt, Datenbank nicht zurückgespielt"
if [[ -f "$current" ]]; then
  warn 'Neue Fassung nicht gesund oder ohne Lebenszeichen; starte die vorige Fassung.'
  if start_release "$current"; then
    end_switch
    fail "Neue Fassung nicht gesund; vorige Fassung app=$CUR_APP läuft wieder. $kept."
  fi
  fail "Neue Fassung nicht gesund, vorige Fassung auch nicht. $kept. Einzelheiten: docker compose ps, docker compose logs app."
fi
if dc "$next" stop >/dev/null 2>&1; then
  end_switch
else
  warn 'Anhalten der neuen Dienste gescheitert.'
fi
fail "Erste Fassung nicht gesund; Dienste angehalten. $kept. Einzelheiten: docker compose logs app."
