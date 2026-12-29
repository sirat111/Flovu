#!/usr/bin/env bash
# Setzt NAME=Wert in /srv/flovu/secrets/<app|backup>.env. Der Wert kommt von stdin und wird nie ausgegeben,
# steht in keinem Argument und keiner Umgebung. Als Betriebs-Nutzer aufrufen, nie mit sudo.
# Aufruf: <wert> | ssh <kurzname> "~/set-secret.sh backup FLOVU_BACKUP_S3_ACCESS_KEY_ID"
set -euo pipefail
# Bytes statt Zeichen: Bereiche wie A-Z gelten ohne Sortierregeln einer Sprache, grep liest jede Zeile.
export LC_ALL=C
umask 077

die() {
  echo "$1 Nichts geändert." >&2
  exit 1
}

file_id="${1:-}"
name="${2:-}"
# Nur die Namen aus docs/entwicklung.md, Schritt 11. Die Passwörter und der age-Empfänger, die
# prepare-server.sh erzeugt, sind mit Absicht nicht dabei: Überschrieben passten sie nicht mehr zur Datenbank.
case "$file_id:$name" in
  backup:FLOVU_BACKUP_STORAGE | backup:FLOVU_BACKUP_S3_ENDPOINT | backup:FLOVU_BACKUP_S3_REGION | \
    backup:FLOVU_BACKUP_S3_BUCKET | backup:FLOVU_BACKUP_S3_PREFIX | backup:FLOVU_BACKUP_S3_ACCESS_KEY_ID | \
    backup:FLOVU_BACKUP_S3_SECRET_ACCESS_KEY | backup:FLOVU_BACKUP_HEARTBEAT_URL | \
    backup:FLOVU_BACKUP_HEARTBEAT_FAIL_URL | backup:FLOVU_BACKUP_REGISTER_HEARTBEAT_URL | \
    backup:FLOVU_BACKUP_REGISTER_HEARTBEAT_FAIL_URL) ;;
  app:FLOVU_ERROR_REPORT_MODE | app:FLOVU_ERROR_REPORT_URL | app:FLOVU_ERROR_REPORT_RESET_URL | \
    app:FLOVU_ERROR_REPORT_HEARTBEAT_URL | app:FLOVU_ERROR_REPORT_CONTENT | \
    app:FLOVU_RETELL_API_KEYS | app:FLOVU_RETELL_SOURCE_IPS | \
    app:FLOVU_RETELL_ADMIN_API_KEY | app:FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS | \
    app:FLOVU_SITE_KEYS) ;;
  *) die "Aufruf: set-secret.sh <app|backup> <NAME>; dieser Name ist für diese Datei nicht vorgesehen." ;;
esac

# Als root gehörte die neue Datei root, und docker compose als Betriebs-Nutzer könnte sie nicht mehr lesen.
[[ "$(id -u)" != 0 ]] || die "Nicht als root und nicht mit sudo aufrufen, sondern als Betriebs-Nutzer."

# Überschreibbar nur für die Tests. Derselbe Name wie in server.env, wo er genau diesen Ordner für Compose
# nennt: Ist er versehentlich gesetzt, zeigt er auf den Ordner, den die Dienste ohnehin lesen.
dir="${FLOVU_SECRETS_DIR:-/srv/flovu/secrets}"
[[ "$dir" == /* ]] || die "FLOVU_SECRETS_DIR muss ein absoluter Pfad sein."
file="$dir/$file_id.env"
[[ -f "$file" ]] || die "Datei fehlt: $file."

value=""
IFS= read -r value || true
value="${value%$'\r'}"
value="${value#$'\xef\xbb\xbf'}"
[[ -n "$value" ]] || die "Kein Wert auf stdin angekommen."
# Weitere Zeilen hießen, dass etwas anderes als der eine Wert in der Leitung steckt.
rest="$(tr -d '[:space:]')"
[[ -z "$rest" ]] || die "Mehr als eine Zeile auf stdin."
unset rest
# Docker Compose deutet in einer env_file \$… und Anführungszeichen um; diese Zeichen kommen unverändert an.
allowed='^[A-Za-z0-9._~:/?&=%+@,_-]+$'
[[ "$value" =~ $allowed ]] || die "Wert enthält ein Zeichen außerhalb von A-Z a-z 0-9 . _ ~ : / ? & = % + @ , -."

# Dieselbe Art Sperre wie deploy.sh und prepare-server.sh, hier für zwei Läufe dieses Skripts.
command -v flock >/dev/null || die "flock fehlt."
{ exec 9>>"$dir/.set-secret.lock"; } 2>/dev/null || die "Sperrdatei im Ordner secrets nicht anlegbar."
flock -n 9 || die "Ein anderer Lauf von set-secret.sh hält die Sperre."

tmp=""
trap '[[ -z "$tmp" ]] || rm -f -- "$tmp"' EXIT
tmp="$(mktemp "$file.XXXXXX")"
# grep endet mit 1, wenn keine andere Zeile übrig bleibt; alles darüber ist ein Lesefehler. Dann abbrechen,
# sonst ersetzte die neue Datei die alte mit nur dieser einen Zeile.
status=0
grep -a -v -- "^$name=" "$file" >"$tmp" || status=$?
((status <= 1)) || die "Datei nicht lesbar: $file."
printf '%s=%s\n' "$name" "$value" >>"$tmp"
chmod 600 "$tmp"
mv -- "$tmp" "$file"
tmp=""
echo "$name gesetzt (${#value} Zeichen)"
