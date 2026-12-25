#!/usr/bin/env bash
# Wegwerf-Zertifikat für den ersten Start auf einem Server, auf den die Adresse noch nicht zeigt (ADR 0064 Nachtrag
# 2026-12-24, docs/betrieb-ernstfall.md Schritte 6 und 8). Umgebung wie deploy.sh (FLOVU_DEPLOY_STATE_DIR,
# FLOVU_DEPLOY_ENV_FILE, wahlweise FLOVU_DEPLOY_WAIT_SECONDS).
#
#   bash deploy/server/temporary-certificate.sh create    vor dem ersten deploy.sh
#   bash deploy/server/temporary-certificate.sh remove    sobald die Adresse auf diesen Server zeigt
#
# Der Türsteher nimmt nur Verbindungen an, für deren Namen er ein Zertifikat hat (strenge SNI), und die Zertifikatsstelle
# stellt keines aus, solange die Adresse woanders hinzeigt: Ohne Zertifikat scheitert das Lebenszeichen des ersten
# Deployments. `create` legt eines, selbst ausgestellt und zwei Tage gültig, für beide Rechnernamen aus server.env neben
# die Wege des Türstehers; solange es dort liegt, fragt er für diese Namen keines an. `remove` löscht es, erstellt den
# Türsteher neu und wartet, bis er unter dem Restaurant-Namen mit einem Zertifikat der Zertifikatsstelle antwortet.
# Beide Befehle dürfen wiederholt werden. Zeigt nie einen Wert aus server.env.
set -euo pipefail

here="${BASH_SOURCE[0]%/*}"
[[ "$here" == "${BASH_SOURCE[0]}" ]] && here=.
# shellcheck source=lib.sh
source "$here/lib.sh"

[[ $# -eq 1 && ("$1" == create || "$1" == remove) ]] ||
  die 'Aufruf: temporary-certificate.sh create|remove.'

load_settings
take_lock
check_legacy_names

guide='docs/betrieb-ernstfall.md'
current="$STATE_DIR/release.env"
dynamic="$DEPLOY_DIR/proxy/dynamic"
[[ -d "$dynamic" ]] || die 'Ordner proxy/dynamic fehlt neben dem Skript.'
key="$dynamic/throwaway-key.pem"
cert="$dynamic/throwaway-cert.pem"
routes="$dynamic/throwaway-certificate.yml"

remove_files() {
  rm -f -- "$routes" "$cert" "$key" 2>/dev/null
}

create() {
  local name names=()
  # Neben einer laufenden Fassung verdrängte es beim nächsten Start des Türstehers das echte Zertifikat.
  [[ ! -e "$current" ]] ||
    die 'Hier läuft schon eine Fassung; ein Wegwerf-Zertifikat gibt es nur vor dem ersten deploy.sh.'
  for name in FLOVU_PUBLIC_HOST FLOVU_OPERATOR_HOST; do
    field_of "$ENV_FILE" "$name"
    # Streng, denn der Wert landet in der Namensliste des Zertifikats: Ein Komma darin hängte einen weiteren Namen an.
    ((FIELD_COUNT == 1)) &&
      [[ "$FIELD_VALUE" =~ ^$OPERATOR_LABEL(\.$OPERATOR_LABEL)+$ && ! "$FIELD_VALUE" =~ ^[0-9.]+$ ]] ||
      die "$name fehlt in server.env, steht mehrfach da oder ist kein Rechnername (klein, mit Punkt)."
    names+=("DNS:$FIELD_VALUE")
  done
  command -v openssl >/dev/null || die 'openssl fehlt auf diesem Server.'
  # Der feste Name im Zertifikat statt des Rechnernamens: Dort ist die Länge begrenzt, in der Namensliste nicht.
  if ! openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 \
    -subj '/CN=flovu-wegwerf-zertifikat' -addext "subjectAltName=${names[0]},${names[1]}" \
    -keyout "$key" -out "$cert" >/dev/null 2>&1; then
    remove_files
    die 'openssl hat kein Zertifikat ausgestellt; nichts angelegt.'
  fi
  # Lesbar für alle, auch der Schlüssel: Der Türsteher läuft als eigener Nutzer, und dem Zertifikat vertraut niemand.
  if ! printf '%s\n' 'tls:' '  certificates:' '    - certFile: /etc/traefik/dynamic/throwaway-cert.pem' \
    '      keyFile: /etc/traefik/dynamic/throwaway-key.pem' >"$routes" ||
    ! chmod 644 "$key" "$cert" "$routes"; then
    remove_files
    die 'Wegwerf-Zertifikat nicht vollständig geschrieben; nichts angelegt.'
  fi
  say 'Fertig: Wegwerf-Zertifikat für beide Rechnernamen liegt bereit. Weiter mit deploy.sh.'
  say "Sobald die Adresse auf diesen Server zeigt: temporary-certificate.sh remove ($guide, Schritt 8)."
}

# Lebenszeichen wie health_once (lib.sh), aber wget prüft hier das Zertifikat: ausgestellt von einer Stelle aus der
# Vertrauensliste im Image des Türstehers, auf diesen Namen. Die Antwort allein genügt nicht: Gleich nach dem Start nimmt
# er kurz Verbindungen mit einem eigenen Ersatz-Zertifikat an, bevor die strenge SNI gilt.
trusted_once() {
  dc "$current" exec -T proxy sh -c \
    'exec wget -q -T 5 -O /dev/null "https://${FLOVU_PUBLIC_HOST:?}:8443/api/health"' >/dev/null 2>&1
}

# Fragt nur ab. Ein weiterer Neustart des Türstehers bestellte erneut und verbrauchte Versuche bei der Zertifikatsstelle.
trusted() {
  local deadline=$((SECONDS + WAIT_SECONDS))
  until trusted_once; do
    ((SECONDS >= deadline)) && return 1
    sleep 2
  done
}

remove() {
  if [[ ! -e "$current" ]]; then
    remove_files || die 'Wegwerf-Zertifikat nicht gelöscht.'
    say 'Fertig: Wegwerf-Zertifikat gelöscht. Es läuft noch keine Fassung.'
    return 0
  fi
  # Wie recreate-proxy.sh: erst alles prüfen, was den neuen Türsteher scheitern ließe, dann löschen.
  read_release "$current" CUR || die "release.env ungültig: $RELEASE_PROBLEM."
  check_operator_allow
  check_compose_config "$current"
  check_operator_allow_compose "$current"
  remove_files || die 'Wegwerf-Zertifikat nicht gelöscht; der Türsteher läuft unverändert.'
  say 'Wegwerf-Zertifikat gelöscht. Erstelle den Türsteher neu; er holt jetzt ein echtes.'
  dc "$current" up -d --no-deps --force-recreate proxy >/dev/null 2>&1 ||
    die 'Türsteher nicht neu erstellt. Diesen Befehl noch einmal.'
  trusted ||
    die "Kein echtes Zertifikat: Der Türsteher antwortet nicht unter der Adresse. Meist zeigt sie noch nicht auf diesen Server (A- und AAAA-Eintrag) oder Port 80 ist zu. Prüfen, dann diesen Befehl noch einmal; nicht öfter als nötig, denn die Zertifikatsstelle lässt nur etwa fünf Fehlversuche je Stunde und Name zu ($guide, Schritt 8)."
  say 'Fertig: Der Türsteher antwortet mit einem Zertifikat der Zertifikatsstelle.'
  say 'Den Betreiber-Namen prüft dieser Befehl nicht; für ihn gilt dasselbe, sobald sein Eintrag hierher zeigt.'
}

"$1"
