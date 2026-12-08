#!/bin/bash
# Bereitet einen eingerichteten Server (setup-host.sh) auf das erste Ausliefern vor
# (docs/entwicklung.md, „Einmalig auf einem neuen Server“). Aufruf mit sudo:
#   sudo bash prepare-server.sh <rechnername> <age-empfänger> <aufstellung.tar.gz>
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

usage='Aufruf: sudo bash prepare-server.sh <rechnername> <age-empfänger> <aufstellung.tar.gz>'
stop() {
  echo "ABBRUCH: $1"
  exit 1
}
(($# == 3)) || { echo "$usage"; exit 2; }
host="$1"
recipient="$2"
bundle="$3"
# Wie FLOVU_PUBLIC_HOST im Programm: klein, Labels aus Buchstaben, Ziffern und Bindestrich, mindestens ein
# Punkt, keine IP, kein Port.
label='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
[[ "$host" =~ ^$label(\.$label)+$ && ! "$host" =~ ^[0-9.]+$ ]] ||
  { echo "Rechnername ungültig (z. B. test.example.de). $usage"; exit 2; }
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
# Wert eines Schlüssels aus einer vorhandenen Datei (nur für nicht geheime Werte), leer wenn keiner.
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
  for value in "$db_super" "$app" "$migrator" "$backup" "$operator" "$probe_super" "$probe_app" \
    "$probe_migrator"; do
    [[ "$value" =~ ^[0-9a-f]{64}$ ]] || stop "Passwort-Erzeugung gescheitert, nichts geschrieben."
  done
  # Erst vollständig in einen Nebenordner schreiben, dann verschieben. Bricht der Lauf beim Verschieben ab,
  # erkennt ein zweiter Lauf den halben Satz und bricht ab, statt neue Passwörter zu erzeugen.
  draft="$(mktemp -d "$s/.new.XXXXXX")"
  printf '%s\n' "POSTGRES_PASSWORD=$db_super" "FLOVU_APP_PASSWORD=$app" \
    "FLOVU_MIGRATOR_PASSWORD=$migrator" "FLOVU_BACKUP_PASSWORD=$backup" \
    "FLOVU_OPERATOR_PASSWORD=$operator" >"$draft/db.env"
  printf '%s\n' "FLOVU_APP_PASSWORD=$app" "FLOVU_ERROR_REPORT_MODE=" "FLOVU_ERROR_REPORT_URL=" \
    "FLOVU_ERROR_REPORT_CONTENT=" "FLOVU_ERROR_REPORT_RESET_URL=" >"$draft/app.env"
  printf '%s\n' "FLOVU_MIGRATOR_PASSWORD=$migrator" "FLOVU_APP_PASSWORD=$app" >"$draft/ops.env"
  printf '%s\n' "POSTGRES_PASSWORD=$probe_super" "FLOVU_APP_PASSWORD=$probe_app" \
    "FLOVU_MIGRATOR_PASSWORD=$probe_migrator" >"$draft/backup-probe.env"
  # Zunächst nur auf dem Server sichern; zweiter Speicherort und Lebenszeichen kommen später dazu.
  printf '%s\n' "FLOVU_BACKUP_DB_PASSWORD=$backup" "FLOVU_BACKUP_PROBE_PASSWORD=$probe_super" \
    "FLOVU_BACKUP_AGE_RECIPIENT=$recipient" "FLOVU_BACKUP_STORAGE=local-only" >"$draft/backup.env"
  unset db_super app migrator backup operator probe_super probe_app probe_migrator value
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
if [[ -e "$base/server.env" ]]; then
  echo "server.env gibt es schon, nichts überschrieben."
else
  # Daneben schreiben, dann umbenennen: Eine halbe Datei hielte ein zweiter Lauf sonst für fertig.
  draft="$(mktemp "$base/.server.env.XXXXXX")"
  printf '%s\n' "FLOVU_PUBLIC_HOST=$host" "FLOVU_SECRETS_DIR=$s" "FLOVU_ACME_DIR=$base/acme" >"$draft"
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

# Was vor dem Echtbetrieb noch fehlt, ohne Werte.
[[ -n "$(value_of "$s/app.env" FLOVU_ERROR_REPORT_MODE)" ]] ||
  echo "HINWEIS: Fehlermeldungen gehen nur ins Protokoll des Servers (kein Meldeweg eingerichtet)."
[[ "$(value_of "$s/backup.env" FLOVU_BACKUP_STORAGE)" != local-only ]] ||
  echo "HINWEIS: Sicherungen liegen nur auf dem Server; zweiter Speicherort und Lebenszeichen fehlen noch."
[[ -s "$s/disk-watch.env" ]] ||
  echo "HINWEIS: Plattenwarnung ohne Melde-Adressen (disk-watch.env fehlt, siehe docs/entwicklung.md)."

echo "VORBEREITUNG-FERTIG"
