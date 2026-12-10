#!/bin/bash
# Bereitet einen eingerichteten Server (setup-host.sh) auf das erste Ausliefern vor
# (docs/entwicklung.md, „Einmalig auf einem neuen Server“). Aufruf mit sudo:
#   sudo bash prepare-server.sh <rechnername> <age-empfänger> <aufstellung.tar.gz> [<betreiber-name>]
# <betreiber-name> ist der eigene Rechnername des Betreiber-Bereichs (ADR 0071). Pflicht auf einem neuen Server
# (wird in server.env geschrieben); auf einem bestehenden steht er in server.env oder wird so ergänzt. Fehlt er,
# bricht das Skript ab, bevor es etwas ändert: Die Aufstellung verlangt ihn bei jedem Compose-Aufruf. Fehlen
# Zugang oder Schlüssel des Betreiber-Bereichs in app.env, nennt ein HINWEIS den Feldnamen; deploy.sh lehnt dann ab.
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
  deploy/server/deploy.sh deploy/server/rollback.sh deploy/server/lib.sh deploy/server/compose.yml
  deploy/server/legacy-env-names.txt deploy/server/postgres/pg_hba.conf deploy/server/proxy/traefik.yml
  deploy/server/proxy/dynamic/fluvo.yml docker/postgres/init/20-fluvo-roles.sh
  docker/postgres/init/30-fluvo-backup-role.sh docker/postgres/init/40-fluvo-operator-role.sh
)

usage='Aufruf: sudo bash prepare-server.sh <rechnername> <age-empfänger> <aufstellung.tar.gz> [<betreiber-name>]'
stop() {
  echo "ABBRUCH: $1"
  exit 1
}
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
if [[ -e "$base/server.env" ]] && ((add_operator_host)); then
  # Bisherige Zeilen unverändert, der Name dahinter; wieder erst daneben, dann umbenannt.
  draft="$(mktemp "$base/.server.env.XXXXXX")"
  cat -- "$base/server.env" >"$draft"
  [[ -z "$(tail -c1 "$draft")" ]] || echo >>"$draft"
  printf '%s\n' "FLOVU_OPERATOR_HOST=$operator_host" >>"$draft"
  chown "$op:$op" "$draft"
  chmod 600 "$draft"
  mv -- "$draft" "$base/server.env"
  draft=''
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
