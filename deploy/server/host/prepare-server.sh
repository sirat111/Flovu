#!/bin/bash
# Bereitet einen eingerichteten Server (setup-host.sh) auf das erste Ausliefern vor
# (docs/entwicklung.md, „Einmalig auf einem neuen Server“). Aufruf mit sudo:
#   sudo bash prepare-server.sh [--drop-proxy-files] <rechnername> <age-empfänger> <aufstellung.tar.gz> [<betreiber-name>]
# <betreiber-name> ist der eigene Rechnername des Betreiber-Bereichs (ADR 0071). Pflicht auf einem neuen Server
# (wird in server.env geschrieben); auf einem bestehenden steht er in server.env oder wird so ergänzt. Fehlt er,
# bricht das Skript ab, bevor es etwas ändert: Die Aufstellung verlangt ihn bei jedem Compose-Aufruf. Fehlen
# Zugang oder Schlüssel des Betreiber-Bereichs in app.env, nennt ein HINWEIS den Feldnamen; deploy.sh lehnt dann ab.
# Steht die Erlaubnisliste FLOVU_OPERATOR_ALLOW in server.env nicht in Form, bricht es vor jeder Änderung ab.
# Liegen im laufenden proxy/dynamic Dateien, die nicht in der Aufstellung sind (etwa ein Wegwerf-Zertifikat), bricht es vor
# dem Tausch ab und nennt sie; `--drop-proxy-files` tauscht bewusst trotzdem, die Dateien sind danach weg.
# Die Aufstellung entsteht auf dem eigenen Rechner aus einem Commit:
#   git archive --format=tar.gz -o flovu-deploy.tar.gz <commit> deploy/server docker/postgres/init
#
# Legt unter /srv/flovu an: app (die Aufstellung), secrets (fünf Geheimnisdateien), state (Zustand des
# Deploy-Befehls), releases (Release-Dateien), acme (Zertifikate des Türstehers) und server.env.
# Wiederholbar: Die Aufstellung wird ersetzt; vorhandene Geheimnisse und eine vorhandene server.env bleiben
# unberührt und müssen zu Rechnername und age-Empfänger passen. Gibt nie ein Passwort aus — nur Namen,
# Rechte und Größen.
set -euo pipefail
umask 077

base=/srv/flovu
op=flovu
# Nutzer des Türstehers im Container (deploy/server/compose.yml, Dienst proxy).
acme_uid=65532
secret_files=(db.env app.env ops.env backup.env backup-probe.env)
# Ohne diese Dateien startet die Aufstellung nicht; geprüft vor dem Tausch.
required=(
  deploy/server/deploy.sh deploy/server/rollback.sh deploy/server/recreate-proxy.sh deploy/server/lib.sh
  deploy/server/temporary-certificate.sh deploy/server/compose.yml
  deploy/server/legacy-env-names.txt deploy/server/postgres/pg_hba.conf deploy/server/proxy/traefik.yml
  deploy/server/proxy/dynamic/fluvo.yml docker/postgres/init/20-fluvo-roles.sh
  docker/postgres/init/30-fluvo-backup-role.sh docker/postgres/init/40-fluvo-operator-role.sh
)

usage='Aufruf: sudo bash prepare-server.sh [--drop-proxy-files] <rechnername> <age-empfänger> <aufstellung.tar.gz> [<betreiber-name>]'
stop() {
  echo "ABBRUCH: $1"
  exit 1
}
drop_proxy_files=0
if [[ "${1:-}" == --drop-proxy-files ]]; then
  drop_proxy_files=1
  shift
fi
(($# == 3 || $# == 4)) || { echo "$usage"; exit 2; }
host="$1"
recipient="$2"
bundle="$3"
operator_host="${4:-}"
# Wie FLOVU_PUBLIC_HOST im Programm: klein, Labels aus Buchstaben, Ziffern und Bindestrich, mindestens ein
# Punkt, keine IP, kein Port.
label='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
host_name_ok() {
  [[ "$1" =~ ^$label(\.$label)+$ && ! "$1" =~ ^[0-9.]+$ ]]
}
host_name_ok "$host" || { echo "Rechnername ungültig (z. B. test.example.de). $usage"; exit 2; }
# Eigener Rechnername des Betreiber-Bereichs (ADR 0071 Punkt 1): verschieden vom ersten, nicht .localhost.
operator_name_ok() {
  host_name_ok "$1" && [[ "$1" != "$host" && "$1" != *.localhost ]]
}
[[ -z "$operator_host" ]] || operator_name_ok "$operator_host" ||
  { echo "Betreiber-Name ungültig (eigener Rechnername, verschieden vom ersten, z. B. betrieb.example.de). $usage"; exit 2; }
# Öffentlicher Schlüssel von age; der private liegt nie auf dem Server.
[[ "$recipient" =~ ^age1[02-9ac-hj-np-z]{58}$ ]] ||
  { echo "age-Empfänger ungültig (öffentlicher Schlüssel, beginnt mit age1). $usage"; exit 2; }
[[ -f "$bundle" && -r "$bundle" ]] || { echo "Aufstellung (tar.gz) fehlt. $usage"; exit 2; }
((EUID == 0)) || { echo "Nur mit sudo. $usage"; exit 2; }
op_uid="$(id -u "$op" 2>/dev/null)" || stop "Betriebs-Nutzer $op fehlt."
for tool in openssl flock tar; do
  command -v "$tool" >/dev/null || stop "$tool fehlt."
done

s="$base/secrets"
# Wert eines Schlüssels aus einer vorhandenen Datei, leer wenn keiner. Nur für Werte, die nicht geheim sind
# (Rechnernamen, age-Empfänger, Art der Ablage); geheime Felder prüft field_ok, ohne den Wert herauszugeben.
value_of() {
  local line
  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$line" == "$2="* ]]; then
      printf '%s' "${line#*=}"
      return 0
    fi
  done <"$1"
  return 0
}
# Ein zweiter Lauf mit anderem Rechnernamen oder Schlüssel ließe sonst still die alten Werte stehen. Beide
# Werte sind öffentlich und dürfen in der Meldung stehen.
if [[ -f "$base/server.env" ]]; then
  old="$(value_of "$base/server.env" FLOVU_PUBLIC_HOST)"
  [[ "$old" == "$host" ]] || stop "server.env nennt den Rechnernamen ${old:-(keinen)}, aufgerufen mit $host."
fi
if [[ -f "$s/backup.env" ]]; then
  old="$(value_of "$s/backup.env" FLOVU_BACKUP_AGE_RECIPIENT)"
  [[ "$old" == "$recipient" ]] ||
    stop "backup.env nennt einen anderen age-Empfänger (${old:-keinen}). Schlüsselwechsel von Hand, siehe docs/entwicklung.md."
fi

# Steht der Name genau einmal da und passt sein Wert auf das Muster? Gibt nichts aus, auch nicht den Wert.
field_ok() {
  local file="$1" name="$2" pattern="$3" line count=0 value=''
  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$line" == "$name="* ]]; then
      value="${line#*=}"
      count=$((count + 1))
    fi
  done <"$file"
  ((count == 1)) && [[ "$value" =~ $pattern ]]
}

# Die Aufstellung verlangt den Namen des Betreiber-Bereichs (ADR 0071): Ohne ihn scheitert jeder Compose-Aufruf,
# auch der Lebenszeichen- und Notfall-Befehle. Deshalb vor jeder Änderung prüfen, nicht erst danach melden. Ein
# neuer Server bekommt ihn als viertes Argument; ein bestehender hat ihn in server.env oder bekommt ihn so dazu.
guide='docs/betrieb-betreiber-bereich.md'
add_operator_host=0
if [[ -f "$base/server.env" ]]; then
  if grep -q '^FLOVU_OPERATOR_HOST=' "$base/server.env"; then
    old="$(value_of "$base/server.env" FLOVU_OPERATOR_HOST)"
    [[ "$(grep -c '^FLOVU_OPERATOR_HOST=' "$base/server.env")" == 1 ]] ||
      stop "server.env nennt FLOVU_OPERATOR_HOST mehrfach. Eine Zeile behalten, dann noch einmal."
    operator_name_ok "$old" ||
      stop "FLOVU_OPERATOR_HOST in server.env ist leer oder kein eigener Rechnername (${old:-leer}). Berichtigen ($guide, Schritt 2), dann noch einmal."
    [[ -z "$operator_host" || "$operator_host" == "$old" ]] ||
      stop "server.env nennt den Betreiber-Namen $old, aufgerufen mit $operator_host."
    operator_host="$old"
  elif [[ -n "$operator_host" ]]; then
    add_operator_host=1
  else
    stop "FLOVU_OPERATOR_HOST fehlt in server.env. Den Namen des Betreiber-Bereichs in server.env nachtragen ($guide, Schritt 2) oder als viertes Argument <betreiber-name> mitgeben; nichts geändert."
  fi
else
  [[ -n "$operator_host" ]] ||
    stop "Neuer Server: den Namen des Betreiber-Bereichs als viertes Argument <betreiber-name> mitgeben (wird als FLOVU_OPERATOR_HOST in server.env geschrieben); nichts geändert. $usage"
fi

# Erlaubnisliste des Betreiber-Namens (ADR 0071 Nachtrag 2026-12-11): Nach dem Tausch wird der Türsteher neu erstellt,
# und der Wert landet in seiner YAML-Datei. Fehlt die Zeile, lässt Compose alle zu; steht sie da, nur CIDR-Einträge aus
# 0-9, a-f, A-F, `.`, `:`, `/` und `,`, IPv4 ab /24 und IPv6 ab /48 — ein `/0` oder ein vertipptes `/3` öffnete still.
# Dieselbe Regel wie check_operator_allow in deploy/server/lib.sh (das Skript läuft ohne lib.sh); beide prüft dieselbe
# Fall-Tabelle in tools/deploy-check. Rückgabe 0: gut, 1: keine CIDR, 2: Präfix zu weit, 3: IPv4 in IPv6-Schreibweise
# (80 Null-Bits und `ffff`, auch mit IPv4 in Punktschreibweise am Ende: Der Türsteher wertet sie als IPv4,
# `::ffff:0:0/96` wäre `0.0.0.0/0`). Der Wert wird nie gezeigt. Den Abgleich mit dem Wert, den Compose dem Türsteher
# gäbe (check_operator_allow_compose in lib.sh), macht dieses Skript nicht: Es läuft vor dem Tausch, ohne lib.sh und auf
# einem neuen Server ohne Release-Datei, ohne die Compose die Aufstellung nicht auflöst; den Türsteher erstellt es nicht.
# Neu erstellen ihn nur deploy.sh, rollback.sh und recreate-proxy.sh, und die gleichen vorher ab.
allow_octet='(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])'
allow_v4="^$allow_octet(\\.$allow_octet){3}/(3[0-2]|[12][0-9]|[0-9])\$"
allow_v6_prefix='/(12[0-8]|1[01][0-9]|[1-9][0-9]|[0-9])$'
allow_v6="^([0-9a-fA-F:]+)$allow_v6_prefix"
allow_v6_dotted="^([0-9a-fA-F:]*:)$allow_octet(\\.$allow_octet){3}$allow_v6_prefix"
allow_entry_ok() {
  local entry="$1" address dotted=0 left right group zero=1 i
  local -a groups=() head=() tail=()
  if [[ "$entry" =~ $allow_v4 ]]; then
    ((${entry##*/} >= 24)) || return 2
    return 0
  fi
  if [[ "$entry" =~ $allow_v6_dotted ]]; then
    address="${BASH_REMATCH[1]}0:0"
    dotted=1
  elif [[ "$entry" =~ $allow_v6 ]]; then
    address="${BASH_REMATCH[1]}"
  else
    return 1
  fi
  [[ "$address" == *:* ]] || return 1
  local IFS=:
  if [[ "$address" == *::* ]]; then
    left="${address%%::*}"
    right="${address#*::}"
    [[ "$right" != *::* && "$right" != :* && "$right" != *: && "$left" != :* && "$left" != *: ]] || return 1
    [[ -z "$left" ]] || head=($left)
    [[ -z "$right" ]] || tail=($right)
    ((${#head[@]} + ${#tail[@]} <= 7)) || return 1
    groups=("${head[@]}")
    for ((i = ${#head[@]} + ${#tail[@]}; i < 8; i++)); do groups+=(0); done
    groups+=("${tail[@]}")
  else
    [[ "$address" != :* && "$address" != *: ]] || return 1
    groups=($address)
    ((${#groups[@]} == 8)) || return 1
  fi
  for group in "${groups[@]}"; do
    [[ "$group" =~ ^[0-9a-fA-F]{1,4}$ ]] || return 1
  done
  for i in 0 1 2 3 4; do
    ((16#${groups[i]} == 0)) || zero=0
  done
  if ((zero && 16#${groups[5]} == 0xffff)); then return 3; fi
  ((dotted == 0)) || return 1
  ((${entry##*/} >= 48)) || return 2
}
allow_list_ok() {
  local value="$1" entry result
  [[ "$value" =~ ^[0-9a-fA-F.:/,]+$ && "$value" != ,* && "$value" != *, && "$value" != *,,* ]] || return 1
  local IFS=,
  for entry in $value; do
    result=0
    allow_entry_ok "$entry" || result=$?
    ((result == 0)) || return "$result"
  done
}
# Ein Wert in Anführungszeichen über mehrere Zeilen: Compose läse eine Zeile darin als Teil dieses Werts, nicht als
# eigene Zeile, und sähe dann womöglich keine Erlaubnisliste.
allow_span="^[[:space:]]*(export[[:space:]]+)?[A-Za-z_][A-Za-z0-9_.-]*[[:space:]]*[=:][[:space:]]*([\"'])(.*)\$"
allow_dq_closed='^([^"\\]|\\.)*"'
if [[ -f "$base/server.env" ]]; then
  allow_lines=0
  allow_mentions=0
  allow_value=''
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ "$line" =~ ^[[:space:]]*# ]] && continue
    if [[ "$line" =~ $allow_span ]]; then
      if [[ "${BASH_REMATCH[2]}" == "'" && "${BASH_REMATCH[3]}" != *"'"* ]] ||
        [[ "${BASH_REMATCH[2]}" == '"' && ! "${BASH_REMATCH[3]}" =~ $allow_dq_closed ]]; then
        stop "FLOVU_OPERATOR_ALLOW: server.env trägt einen Wert in Anführungszeichen über mehrere Zeilen; Compose liest die Datei dann anders als dieses Skript (docs/betrieb-ernstfall.md, Abschnitt 10). Wert nicht gezeigt; nichts geändert."
      fi
    fi
    [[ "$line" == *FLOVU_OPERATOR_ALLOW* ]] && allow_mentions=$((allow_mentions + 1))
    if [[ "$line" == FLOVU_OPERATOR_ALLOW=* ]]; then
      allow_lines=$((allow_lines + 1))
      allow_value="${line#*=}"
    fi
  done <"$base/server.env"
  allow_guide='docs/betrieb-ernstfall.md, Abschnitt 10'
  ((allow_mentions == allow_lines && allow_lines <= 1)) ||
    stop "FLOVU_OPERATOR_ALLOW steht in server.env mehrfach oder nicht in der Form FLOVU_OPERATOR_ALLOW=<Liste> ($allow_guide). Wert nicht gezeigt; nichts geändert."
  [[ "$allow_value" != *$'\r'* ]] ||
    stop "FLOVU_OPERATOR_ALLOW in server.env: die Zeile endet mit einem Windows-Zeilenende (Zeichen CR); server.env mit Unix-Zeilenenden speichern ($allow_guide). Wert nicht gezeigt; nichts geändert."
  allow_result=0
  ((allow_lines == 0)) || allow_list_ok "$allow_value" || allow_result=$?
  allow_value=''
  ((allow_result != 3)) ||
    stop "FLOVU_OPERATOR_ALLOW in server.env: IPv4 in IPv6-Schreibweise nicht erlaubt, IPv4 direkt eintragen ($allow_guide). Wert nicht gezeigt; nichts geändert."
  ((allow_result != 2)) ||
    stop "FLOVU_OPERATOR_ALLOW in server.env: Präfix zu weit (erlaubt IPv4 ab /24, IPv6 ab /48; alle Adressen nur ohne die Zeile) ($allow_guide). Wert nicht gezeigt; nichts geändert."
  ((allow_result == 0)) ||
    stop "FLOVU_OPERATOR_ALLOW in server.env ist leer oder keine Liste von CIDR-Einträgen (nur 0-9, a-f, A-F, Punkt, Doppelpunkt, Schrägstrich, Komma; jeder Eintrag mit Präfix) ($allow_guide). Wert nicht gezeigt; nichts geändert."
fi

# Halbfertiges räumt ein Abbruch weg; die laufende Aufstellung und fertige Geheimnisse bleiben. Bricht der
# Lauf zwischen den beiden Umbenennungen der Aufstellung ab, kommt die bisherige zurück.
work=''
fresh=''
draft=''
cleanup() {
  [[ -z "$work" ]] || rm -rf -- "$work"
  [[ -z "$fresh" ]] || rm -rf -- "$fresh"
  [[ -z "$draft" ]] || rm -rf -- "$draft"
  if [[ ! -e "$base/app" && -d "$base/app.old" ]]; then mv -- "$base/app.old" "$base/app"; fi
}
trap cleanup EXIT

echo "--- 1 Ordner"
install -d -o "$op" -g "$op" -m 755 "$base"
install -d -o "$op" -g "$op" -m 700 "$s" "$base/state" "$base/releases"
install -d -o "$acme_uid" -g "$acme_uid" -m 700 "$base/acme"

# Dieselbe Sperre wie deploy.sh und rollback.sh: Die Aufstellung wird nie mitten in einem Lauf getauscht,
# und zwei Läufe dieses Skripts räumen sich nicht gegenseitig weg.
lock="$base/state/deploy.lock"
[[ -e "$lock" ]] || install -o "$op" -g "$op" -m 600 /dev/null "$lock"
exec 9>>"$lock"
flock -n 9 || stop "Ein anderer Lauf (Deploy, Rückroll oder dieses Skript) hält die Sperre. Danach noch einmal starten."

# Rest eines abgebrochenen Laufs: bisherige Aufstellung zurück, Entwürfe weg.
if [[ ! -e "$base/app" && -d "$base/app.old" ]]; then mv -- "$base/app.old" "$base/app"; fi
rm -rf -- "$base"/app.new.* "$s"/.new.*
install -d -o "$op" -g "$op" -m 755 "$base/app"
ls -ld "$base" "$base"/*/
case "$op_uid" in
  999 | 1000 | "$acme_uid")
    echo "HINWEIS: $op hat die uid $op_uid wie ein Container-Nutzer; ein Ausbruch aus dem Container hätte seine Rechte."
    ;;
esac

# Geheimnisse vor jeder Änderung prüfen: Ein halber oder leerer Satz bricht ab, bevor die Aufstellung
# getauscht wird.
present=()
for name in "${secret_files[@]}"; do
  if [[ -e "$s/$name" ]]; then present+=("$name"); fi
done
if ((${#present[@]} == ${#secret_files[@]})); then
  for name in "${secret_files[@]}"; do
    [[ -s "$s/$name" ]] || stop "$name ist leer. Von Hand klären, nichts geändert."
  done
elif ((${#present[@]} > 0)); then
  # Halb angelegt: Neue Passwörter passten nicht mehr zu einer schon eingerichteten Datenbank.
  stop "Nur ein Teil der Geheimnisdateien ist da (${present[*]}). Von Hand klären, nichts geändert."
fi

echo "--- 2 Aufstellung"
# Eine eigene Kopie prüfen und auspacken, damit niemand die Datei zwischen Prüfung und Auspacken tauscht.
work="$(mktemp -d)"
install -m 600 -- "$bundle" "$work/bundle.tar.gz"
# Nur die beiden Ordner der Aufstellung, keine absoluten Pfade, kein `..`, nur Dateien und Ordner. Die
# Listen erst ganz lesen: Ein `grep -q` in einer Pipe beendete tar vorzeitig, und pipefail hielte das für
# „nichts gefunden“.
names="$(tar -tzf "$work/bundle.tar.gz")" || stop "Aufstellung nicht lesbar."
kinds="$(tar -tvzf "$work/bundle.tar.gz")" || stop "Aufstellung nicht lesbar."
while IFS= read -r entry; do
  # git archive nimmt die Elternordner als eigene Einträge mit.
  [[ "$entry" =~ ^(deploy/|docker/|docker/postgres/)$ ]] && continue
  [[ "$entry" =~ ^(deploy/server|docker/postgres/init)(/|$) && ! "$entry" =~ (^|/)\.\.(/|$) ]] ||
    stop "Aufstellung enthält einen fremden Pfad. Neu erzeugen mit git archive (siehe oben)."
done <<<"$names"
other=0
grep -qvE '^[-d]' <<<"$kinds" || other=$?
((other == 1)) || stop "Aufstellung enthält Verknüpfungen oder Geräte, oder die Prüfung scheiterte."
for file in "${required[@]}"; do
  grep -qxF -- "$file" <<<"$names" || stop "$file fehlt in der Aufstellung."
done
# Erst daneben auspacken, dann tauschen: Dateien einer älteren Aufstellung bleiben nicht liegen.
fresh="$(mktemp -d "$base/app.new.XXXXXX")"
tar -xzf "$work/bundle.tar.gz" -C "$fresh" --no-same-owner --no-same-permissions
# Lesbar für die Dienste (Init-Skripte der Datenbank), ausführbar nur, was es im Commit war.
chmod -R u+rwX,go+rX,go-w,a-st "$fresh"
chown -R "$op:$op" "$fresh"
chmod 755 "$fresh"
# Der Tausch nimmt alles mit, was im laufenden proxy/dynamic liegt. Eine Datei, die nicht in der Aufstellung ist, hat
# jemand von Hand angelegt (etwa das Wegwerf-Zertifikat der Übung); sie verschwände still, und mit ihr ihr Weg am Türsteher. Genannt wird
# nur der Dateiname, nie der Inhalt.
live_dynamic="$base/app/deploy/server/proxy/dynamic"
extra=()
shopt -s nullglob dotglob
for path in "$live_dynamic"/*; do
  [[ -e "$fresh/deploy/server/proxy/dynamic/${path##*/}" ]] || extra+=("${path##*/}")
done
shopt -u nullglob dotglob
if ((${#extra[@]} > 0)); then
  ((drop_proxy_files)) ||
    stop "Im laufenden proxy/dynamic liegen Dateien, die nicht in der Aufstellung sind: ${extra[*]}. Der Tausch entfernte sie samt ihrer Wege am Türsteher. Erst klären (ein Wegwerf-Zertifikat, throwaway-…, löscht temporary-certificate.sh remove: docs/betrieb-ernstfall.md, Schritt 8); bewusst ohne sie weiter mit --drop-proxy-files als erstem Argument. Nichts getauscht."
  echo "WARNUNG: --drop-proxy-files: entfernt aus proxy/dynamic: ${extra[*]}"
fi
# Erst den Namen in server.env, dann der Tausch: Die neue Aufstellung verlangt ihn bei jedem Compose-Aufruf. Bricht
# der Lauf nach dem Tausch ab, trägt server.env ihn schon; die bisherige Aufstellung übergeht ihn.
if ((add_operator_host)); then
  # Bisherige Zeilen unverändert, der Name dahinter; erst daneben, dann umbenannt.
  draft="$(mktemp "$base/.server.env.XXXXXX")"
  cat -- "$base/server.env" >"$draft"
  [[ -z "$(tail -c1 "$draft")" ]] || echo >>"$draft"
  printf '%s\n' "FLOVU_OPERATOR_HOST=$operator_host" >>"$draft"
  chown "$op:$op" "$draft"
  chmod 600 "$draft"
  mv -- "$draft" "$base/server.env"
  draft=''
fi
rm -rf -- "$base/app.old"
mv -- "$base/app" "$base/app.old"
mv -- "$fresh" "$base/app"
fresh=''
rm -rf -- "$base/app.old"
ls "$base/app/deploy/server" "$base/app/docker/postgres/init"

echo "--- 3 Geheimnisse"
if ((${#present[@]} > 0)); then
  echo "Geheimnisse gibt es schon, nichts überschrieben."
else
  pw() { openssl rand -hex 32; }
  db_super="$(pw)"
  app="$(pw)"
  migrator="$(pw)"
  backup="$(pw)"
  operator="$(pw)"
  probe_super="$(pw)"
  probe_app="$(pw)"
  probe_migrator="$(pw)"
  # Schlüssel des zweiten Faktors der Betreiber-Konten (ADR 0071): 32 Byte Zufall als base64url, nur in app.env.
  totp_key="$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\r\n')"
  for value in "$db_super" "$app" "$migrator" "$backup" "$operator" "$probe_super" "$probe_app" \
    "$probe_migrator"; do
    [[ "$value" =~ ^[0-9a-f]{64}$ ]] || stop "Passwort-Erzeugung gescheitert, nichts geschrieben."
  done
  [[ "$totp_key" =~ ^[A-Za-z0-9_-]{43}$ ]] || stop "Schlüssel-Erzeugung gescheitert, nichts geschrieben."
  # Erst vollständig in einen Nebenordner schreiben, dann verschieben. Bricht der Lauf beim Verschieben ab,
  # erkennt ein zweiter Lauf den halben Satz und bricht ab, statt neue Passwörter zu erzeugen.
  draft="$(mktemp -d "$s/.new.XXXXXX")"
  printf '%s\n' "POSTGRES_PASSWORD=$db_super" "FLOVU_APP_PASSWORD=$app" \
    "FLOVU_MIGRATOR_PASSWORD=$migrator" "FLOVU_BACKUP_PASSWORD=$backup" \
    "FLOVU_OPERATOR_PASSWORD=$operator" >"$draft/db.env"
  printf '%s\n' "FLOVU_APP_PASSWORD=$app" "FLOVU_OPERATOR_PASSWORD=$operator" \
    "FLOVU_OPERATOR_TOTP_KEY=$totp_key" "FLOVU_ERROR_REPORT_MODE=" "FLOVU_ERROR_REPORT_URL=" \
    "FLOVU_ERROR_REPORT_CONTENT=" "FLOVU_ERROR_REPORT_RESET_URL=" >"$draft/app.env"
  printf '%s\n' "FLOVU_MIGRATOR_PASSWORD=$migrator" "FLOVU_APP_PASSWORD=$app" >"$draft/ops.env"
  printf '%s\n' "POSTGRES_PASSWORD=$probe_super" "FLOVU_APP_PASSWORD=$probe_app" \
    "FLOVU_MIGRATOR_PASSWORD=$probe_migrator" >"$draft/backup-probe.env"
  # Zunächst nur auf dem Server sichern; zweiter Speicherort und Lebenszeichen kommen später dazu.
  printf '%s\n' "FLOVU_BACKUP_DB_PASSWORD=$backup" "FLOVU_BACKUP_PROBE_PASSWORD=$probe_super" \
    "FLOVU_BACKUP_AGE_RECIPIENT=$recipient" "FLOVU_BACKUP_STORAGE=local-only" >"$draft/backup.env"
  unset db_super app migrator backup operator totp_key probe_super probe_app probe_migrator value
  chown "$op:$op" "$draft"/*.env
  chmod 600 "$draft"/*.env
  for name in "${secret_files[@]}"; do
    mv -- "$draft/$name" "$s/$name"
  done
  rmdir -- "$draft"
  draft=''
  echo "fünf Dateien angelegt, Passwörter frisch erzeugt"
fi
ls -l "$s"

echo "--- 4 Server-Einstellungsdatei"
if ((add_operator_host)); then
  # Schon vor dem Tausch der Aufstellung ergänzt (Schritt 2).
  echo "server.env gibt es schon; FLOVU_OPERATOR_HOST ergänzt, sonst nichts geändert."
elif [[ -e "$base/server.env" ]]; then
  echo "server.env gibt es schon, nichts überschrieben."
else
  # Daneben schreiben, dann umbenennen: Eine halbe Datei hielte ein zweiter Lauf sonst für fertig.
  draft="$(mktemp "$base/.server.env.XXXXXX")"
  printf '%s\n' "FLOVU_PUBLIC_HOST=$host" "FLOVU_OPERATOR_HOST=$operator_host" "FLOVU_SECRETS_DIR=$s" \
    "FLOVU_ACME_DIR=$base/acme" >"$draft"
  chown "$op:$op" "$draft"
  chmod 600 "$draft"
  mv -- "$draft" "$base/server.env"
  draft=''
fi
# Nur Namen: Von Hand eingetragene Werte gehören nicht in die Ausgabe.
while IFS= read -r line || [[ -n "$line" ]]; do
  if [[ "$line" =~ ^([A-Za-z_][A-Za-z0-9_]*)= ]]; then echo "${BASH_REMATCH[1]}"; fi
done <"$base/server.env"
echo "FLOVU_PUBLIC_HOST=$host"
echo "FLOVU_OPERATOR_HOST=$operator_host"

# Was vor dem Echtbetrieb noch fehlt, ohne Werte.
[[ -n "$(value_of "$s/app.env" FLOVU_ERROR_REPORT_MODE)" ]] ||
  echo "HINWEIS: Fehlermeldungen gehen nur ins Protokoll des Servers (kein Meldeweg eingerichtet)."
[[ "$(value_of "$s/backup.env" FLOVU_BACKUP_STORAGE)" != local-only ]] ||
  echo "HINWEIS: Sicherungen liegen nur auf dem Server; zweiter Speicherort und Lebenszeichen fehlen noch."
[[ -s "$s/disk-watch.env" ]] ||
  echo "HINWEIS: Plattenwarnung ohne Melde-Adressen (disk-watch.env fehlt, siehe docs/entwicklung.md)."
# Zugang und Schlüssel des Betreiber-Bereichs in app.env: Die Aufstellung selbst braucht sie nicht, das Programm
# schon; deploy.sh lehnt eine neue Fassung ohne sie ab, bevor es etwas holt. Nur Feldnamen, nie Werte.
field_ok "$s/app.env" FLOVU_OPERATOR_PASSWORD '^[A-Za-z0-9._~:/?&=%+@,-]{32,200}$' ||
  echo "HINWEIS: FLOVU_OPERATOR_PASSWORD in app.env fehlt, ist leer, steht mehrfach da oder hat nicht die erwartete Form; vor dem Ausliefern nachholen ($guide, Schritt 2)."
field_ok "$s/app.env" FLOVU_OPERATOR_TOTP_KEY '^[A-Za-z0-9_-]{43}$' ||
  echo "HINWEIS: FLOVU_OPERATOR_TOTP_KEY in app.env fehlt, ist leer, steht mehrfach da oder ist nicht 32 Byte in base64url; vor dem Ausliefern nachholen ($guide, Schritt 2)."
echo "VORBEREITUNG-FERTIG"
