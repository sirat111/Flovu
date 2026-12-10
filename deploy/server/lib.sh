# shellcheck shell=bash
# Gemeinsame Teile von deploy.sh und rollback.sh (ADR 0064 Abschnitt 6). Wird nur eingelesen, nie selbst
# gestartet.
#
# Grundsätze, die beide Skripte über diese Datei einhalten:
#   - Ausgabe nur feste Zeilen mit Uhrzeit, Images und Zahlen. Was Docker und die Container schreiben, geht
#     nach /dev/null oder wird nur nach einer Zahl bzw. einem Ereignisnamen durchsucht: Es kann Werte aus den
#     Geheimnisdateien enthalten. Aus der Server-Umgebungsdatei wird nichts gezeigt, auch kein Pfad.
#   - Release-Datei und Server-Umgebungsdatei werden nie eingelesen (`source`), sondern Zeile für Zeile
#     geprüft: Eine Datei mit `$(…)` darf nichts ausführen.
#   - Wenige fremde Prozesse (Uhrzeit, Vergleiche, Zerlegen in der Bash selbst): Unter Git-Bash, wo die Tests
#     auch laufen, kostet jeder Prozess spürbar Zeit.

# Uhrzeit in UTC über das printf der Bash. Exportiert, weil die Bash die Zeitzone nur so übernimmt.
export TZ=UTC

# Zustandsdateien und Sperre gehören nur dem Betriebs-Nutzer.
umask 077

DEPLOY_DIR="${BASH_SOURCE[0]%/*}"
[[ "$DEPLOY_DIR" == "${BASH_SOURCE[0]}" ]] && DEPLOY_DIR=.
DEPLOY_DIR="$(cd "$DEPLOY_DIR" && pwd)"
COMPOSE_FILE_PATH="$DEPLOY_DIR/compose.yml"
LEGACY_LIST="$DEPLOY_DIR/legacy-env-names.txt"

RELEASE_KEYS=(FLOVU_APP_IMAGE FLOVU_OPS_IMAGE FLOVU_BACKUP_IMAGE)
# `<repo>@sha256:<64 hex>`, wahlweise mit Registry samt Port davor; kein Tag, kein anderes Verfahren.
IMAGE_PATTERN='^([a-z0-9.-]+(:[0-9]+)?/)?[a-z0-9]+([._/-][a-z0-9]+)*@sha256:[0-9a-f]{64}$'

# Uhrzeit nach NOW, ohne Unterprozess (eine Befehlsersetzung `$(…)` kostete je Zeile einen).
now() {
  printf -v NOW '%(%Y-%m-%dT%H:%M:%SZ)T' -1
}

say() {
  now
  printf '%s %s\n' "$NOW" "$*"
}

warn() {
  now
  printf '%s WARNUNG: %s\n' "$NOW" "$*" >&2
}

die() {
  now
  printf '%s Abbruch: %s\n' "$NOW" "$*" >&2
  exit 1
}

# Liest die Pflicht-Einstellungen des Befehls. Pfade werden nie ausgegeben.
load_settings() {
  STATE_DIR="${FLOVU_DEPLOY_STATE_DIR:-}"
  ENV_FILE="${FLOVU_DEPLOY_ENV_FILE:-}"
  WAIT_SECONDS="${FLOVU_DEPLOY_WAIT_SECONDS:-180}"
  [[ -n "$STATE_DIR" && -d "$STATE_DIR" ]] || die 'FLOVU_DEPLOY_STATE_DIR fehlt oder ist kein Ordner.'
  [[ -n "$ENV_FILE" && -f "$ENV_FILE" && -r "$ENV_FILE" ]] ||
    die 'FLOVU_DEPLOY_ENV_FILE fehlt oder ist keine lesbare Datei.'
  # Nur Ziffern: Der Wert landet in Rechenausdrücken der Bash, die sonst Befehle ausführen könnten.
  [[ "$WAIT_SECONDS" =~ ^[1-9][0-9]{0,3}$ ]] ||
    die 'FLOVU_DEPLOY_WAIT_SECONDS muss eine ganze Zahl von 1 bis 9999 sein.'
  [[ -f "$COMPOSE_FILE_PATH" ]] || die 'compose.yml fehlt neben dem Skript.'

  # Compose nimmt Variablen der Shell vor denen aus `--env-file`. Damit Images nur aus der Release-Datei
  # und alles andere nur aus der Server-Umgebungsdatei kommen, fallen die eigenen Einstellungen der Shell
  # weg, ebenso Compose-Einstellungen, die andere Dateien oder Profile unterschieben würden. Der
  # Projektname bleibt: Die Prüfung mit Wegwerf-„Server“ (tools/deploy-check) setzt ihn.
  local name
  for name in $(compgen -e); do
    case "$name" in
      FLOVU_DEPLOY_*) ;;
      FLOVU_* | COMPOSE_FILE | COMPOSE_PROFILES | COMPOSE_ENV_FILES | COMPOSE_PATH_SEPARATOR) unset "$name" ;;
    esac
  done
}

# Schreibt `aus`, `an` oder `unbekannt`. Die Liste kommt direkt vom Kernel (/proc/swaps, für jeden Nutzer
# lesbar): `swapon` liegt unter Debian in /usr/sbin, das im Suchpfad eines Betriebs-Nutzers per ssh fehlt.
# Unlesbar, mit Lesefehler oder ohne die Kopfzeile des Kernels gilt als `unbekannt`, nie als `aus`. Gelesen
# mit `cat` statt mit der Bash, weil `cat` auch einen Lesefehler mitten in der Datei mit Exit ≠ 0 meldet.
swap_state() {
  local list rest=''
  if ! list="$(cat /proc/swaps 2>/dev/null)" || [[ "${list%%$'\n'*}" != Filename[[:space:]]* ]]; then
    printf '%s\n' unbekannt
    return 0
  fi
  [[ "$list" == *$'\n'* ]] && rest="${list#*$'\n'}"
  if [[ -n "${rest//[[:space:]]/}" ]]; then
    printf '%s\n' an
  else
    printf '%s\n' aus
  fi
}

# Sperre ohne Warten: Ein zweiter Lauf bricht ab, statt hinter dem ersten weiterzumachen. Der Lauf, der die
# Sperre hält, schreibt sein Protokoll selbst.
take_lock() {
  { exec 9>>"$STATE_DIR/deploy.lock"; } 2>/dev/null || die 'Sperre im Zustandsordner nicht anlegbar.'
  flock -n 9 || die 'Ein anderer Deploy- oder Rückroll-Lauf hält die Sperre.'
}

# Alte Einstellungsnamen (ADR 0063) in der Shell und in der Server-Umgebungsdatei. Compose überginge sie
# still, das Programm liefe mit Vorgaben statt mit den gewollten Werten. Die Meldung nennt nur Namen.
check_legacy_names() {
  [[ -f "$LEGACY_LIST" ]] || die 'legacy-env-names.txt fehlt neben dem Skript.'
  local -A legacy=() found=()
  local line name
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    [[ -z "$line" || "$line" == '#'* ]] && continue
    [[ "$line" =~ ^[A-Z][A-Z0-9_]*$ ]] || die 'legacy-env-names.txt enthält eine ungültige Zeile.'
    legacy["$line"]=1
    [[ -n "${!line+x}" ]] && found["$line"]=1
  done <"$LEGACY_LIST"

  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$line" =~ ^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*(=|$) ]]; then
      name="${BASH_REMATCH[2]}"
      [[ -n "${legacy[$name]+x}" ]] && found["$name"]=1
    fi
  done <"$ENV_FILE"

  ((${#found[@]} == 0)) && return 0
  local pairs=()
  while IFS= read -r name; do
    pairs+=("$name → FLOVU_${name#*_}")
  done < <(printf '%s\n' "${!found[@]}" | sort)
  local joined
  printf -v joined '%s, ' "${pairs[@]}"
  die "Alte Einstellungsnamen gesetzt (${#pairs[@]}): ${joined%, }. In der Umgebungsdatei bzw. der Shell umbenennen, dann neu starten."
}

# Wert eines Namens aus einer Einstellungs- oder Geheimnisdatei nach FIELD_VALUE, ohne ihn auszugeben; FIELD_COUNT
# sagt, wie oft der Name dort steht (0: fehlt). Zeilenweise gelesen, nie eingelesen (`source`).
field_of() {
  local file="$1" name="$2" line
  FIELD_VALUE=''
  FIELD_COUNT=0
  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$line" == "$name="* ]]; then
      FIELD_VALUE="${line#*=}"
      FIELD_COUNT=$((FIELD_COUNT + 1))
    fi
  done <"$file"
}

# Compose-Konfiguration der Fassung prüfen, bevor etwas geholt, gesichert oder gestartet wird. Die Ausgabe von
# Compose bleibt ungezeigt, weil sie Werte aus den Geheimnisdateien zitieren kann (etwa bei einer kaputten
# Zeile); genannt werden nur die Namen fehlender Pflicht-Variablen. Alles andere zeigt der Aufruf von Hand.
check_compose_config() {
  local out line names=()
  out="$(dc "$1" --profile ops config -q 2>&1)" && return 0
  while IFS= read -r line; do
    if [[ "$line" =~ required\ variable\ ([A-Z_][A-Z0-9_]{0,60})\ is\ missing\ a\ value ]]; then
      names+=("${BASH_REMATCH[1]}")
    fi
  done <<<"$out"
  if ((${#names[@]} > 0)); then
    local joined
    printf -v joined '%s, ' "${names[@]}"
    die "Compose-Konfiguration ungültig (config -q): ${joined%, } ohne Wert in der Server-Umgebungsdatei (server.env). Eintragen, dann noch einmal; Weg in docs/betrieb-betreiber-bereich.md, Schritt 2."
  fi
  die 'Compose-Konfiguration ungültig. Die Meldung von Compose zeigt dieser Befehl nicht (sie kann Werte enthalten); von Hand ansehen mit: docker compose -f <app>/deploy/server/compose.yml --env-file <server.env> --env-file <state>/release.env --profile ops config -q'
}

# Name, Zugang und Schlüssel des Betreiber-Bereichs (ADR 0071) in Form, bevor eine neue Fassung startet: Ohne sie
# startet das Programm nicht. Die Meldungen nennen nur Feldnamen und Dateinamen, nie Werte.
OPERATOR_LABEL='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
OPERATOR_PASSWORD_PATTERN='^[A-Za-z0-9._~:/?&=%+@,-]{32,200}$'
OPERATOR_TOTP_KEY_PATTERN='^[A-Za-z0-9_-]{43}$'
check_operator_settings() {
  local guide='docs/betrieb-betreiber-bereich.md, Schritt 2' public secrets password
  field_of "$ENV_FILE" FLOVU_PUBLIC_HOST
  public="$FIELD_VALUE"
  field_of "$ENV_FILE" FLOVU_OPERATOR_HOST
  ((FIELD_COUNT == 1)) && [[ -n "$FIELD_VALUE" ]] ||
    die "FLOVU_OPERATOR_HOST fehlt in der Server-Umgebungsdatei (server.env) oder steht mehrfach da ($guide)."
  [[ "$FIELD_VALUE" =~ ^$OPERATOR_LABEL(\.$OPERATOR_LABEL)+$ && ! "$FIELD_VALUE" =~ ^[0-9.]+$ &&
    "$FIELD_VALUE" != *.localhost && "$FIELD_VALUE" != "$public" ]] ||
    die "FLOVU_OPERATOR_HOST in server.env ist kein eigener Rechnername (klein, mit Punkt, nicht .localhost, verschieden von FLOVU_PUBLIC_HOST)."

  field_of "$ENV_FILE" FLOVU_SECRETS_DIR
  secrets="$FIELD_VALUE"
  [[ -n "$secrets" && -f "$secrets/app.env" && -r "$secrets/app.env" ]] ||
    die 'app.env im Ordner FLOVU_SECRETS_DIR fehlt oder ist nicht lesbar.'
  field_of "$secrets/app.env" FLOVU_OPERATOR_PASSWORD
  ((FIELD_COUNT == 1)) && [[ "$FIELD_VALUE" =~ $OPERATOR_PASSWORD_PATTERN ]] ||
    die "FLOVU_OPERATOR_PASSWORD in app.env fehlt, ist leer, steht mehrfach da oder hat nicht die Form eines erzeugten Passworts ($guide)."
  password="$FIELD_VALUE"
  # Das Programm meldet sich mit dem Passwort aus app.env an; gesetzt wurde die Rolle mit dem aus db.env.
  # Ohne lesbare db.env ließe sich das nicht prüfen; das soll auffallen, statt den Vergleich still auszulassen.
  [[ -f "$secrets/db.env" && -r "$secrets/db.env" ]] ||
    die 'db.env im Ordner FLOVU_SECRETS_DIR fehlt oder ist nicht lesbar; das Passwort der Betreiber-Rolle lässt sich nicht abgleichen.'
  field_of "$secrets/db.env" FLOVU_OPERATOR_PASSWORD
  ((FIELD_COUNT == 1)) ||
    die "FLOVU_OPERATOR_PASSWORD in db.env fehlt oder steht mehrfach da ($guide)."
  [[ "$FIELD_VALUE" == "$password" ]] ||
    die "FLOVU_OPERATOR_PASSWORD in app.env stimmt nicht mit dem in db.env überein ($guide)."
  password=''
  field_of "$secrets/app.env" FLOVU_OPERATOR_TOTP_KEY
  ((FIELD_COUNT == 1)) && [[ "$FIELD_VALUE" =~ $OPERATOR_TOTP_KEY_PATTERN ]] ||
    die "FLOVU_OPERATOR_TOTP_KEY in app.env fehlt, ist leer, steht mehrfach da oder ist nicht 32 Byte in base64url ohne = ($guide)."
  FIELD_VALUE=''
}

# pg_hba.conf liest die Datenbank nur beim Start ihres Containers aus der eingebundenen Datei. Hat
# prepare-server.sh eine neue Aufstellung ausgepackt, sieht ein schon laufender Container noch die alte Datei;
# neue Zeilen (etwa für fluvo_operator) wirkten dann nicht, und das Programm käme nicht an die Datenbank. Ohne
# laufende Fassung (erstes Deployment) darf der Container fehlen.
check_running_hba() {
  local release="$1" first="$2" live shipped="$DEPLOY_DIR/postgres/pg_hba.conf"
  [[ -f "$shipped" ]] || die 'postgres/pg_hba.conf fehlt neben dem Skript.'
  # Der Pfad steht im Befehl der Shell im Container, nicht als eigenes Argument: Git-Bash (Prüfung unter Windows)
  # schriebe ein Argument mit führendem `/` sonst in einen Windows-Pfad um.
  if ! live="$(dc "$release" exec -T db sh -c 'exec cat /etc/postgresql/pg_hba.conf' 2>/dev/null)"; then
    ((first)) && return 0
    die 'pg_hba.conf des laufenden Datenbank-Containers nicht lesbar (läuft der Dienst db?). Erst klären: docker compose … ps db.'
  fi
  [[ "$live" == "$(<"$shipped")" ]] ||
    die 'pg_hba.conf im laufenden Datenbank-Container ist nicht die ausgelieferte. Erst die Datenbank neu erstellen (kurze Unterbrechung): docker compose … up -d --force-recreate db — dann deploy.sh noch einmal (docs/betrieb-betreiber-bereich.md, Schritt 3).'
}

# Prüft eine Release-Datei und legt ihre Images in <präfix>_APP, <präfix>_OPS, <präfix>_BACKUP ab. Jede
# Zeile muss genau `<schlüssel>=<image>` sein, jeder Schlüssel genau einmal; sonst Exit ≠ 0 und eine Zeile
# in RELEASE_PROBLEM (ohne Inhalt der Datei).
read_release() {
  local file="$1" prefix="$2" line key value number=0
  local -A seen=()
  RELEASE_PROBLEM=''
  if [[ ! -f "$file" || ! -r "$file" ]]; then
    RELEASE_PROBLEM='Datei fehlt oder ist nicht lesbar'
    return 1
  fi
  while IFS= read -r line || [[ -n "$line" ]]; do
    number=$((number + 1))
    if [[ ! "$line" =~ ^([A-Z_]+)=(.*)$ ]]; then
      RELEASE_PROBLEM="Zeile $number ist keine Zuweisung"
      return 1
    fi
    key="${BASH_REMATCH[1]}"
    value="${BASH_REMATCH[2]}"
    case "$key" in
      FLOVU_APP_IMAGE | FLOVU_OPS_IMAGE | FLOVU_BACKUP_IMAGE) ;;
      *)
        RELEASE_PROBLEM="Zeile $number: unbekannter Schlüssel"
        return 1
        ;;
    esac
    if [[ -n "${seen[$key]+x}" ]]; then
      RELEASE_PROBLEM="Zeile $number: $key doppelt"
      return 1
    fi
    if [[ ! "$value" =~ $IMAGE_PATTERN ]]; then
      RELEASE_PROBLEM="Zeile $number: $key ist kein Image mit sha256-Digest"
      return 1
    fi
    seen["$key"]="$value"
  done <"$file"
  for key in "${RELEASE_KEYS[@]}"; do
    if [[ -z "${seen[$key]+x}" ]]; then
      RELEASE_PROBLEM="$key fehlt"
      return 1
    fi
  done
  printf -v "${prefix}_APP" '%s' "${seen[FLOVU_APP_IMAGE]}"
  printf -v "${prefix}_OPS" '%s' "${seen[FLOVU_OPS_IMAGE]}"
  printf -v "${prefix}_BACKUP" '%s' "${seen[FLOVU_BACKUP_IMAGE]}"
}

# Schreibt eine Release-Datei in fester Form, erst daneben, dann umbenannt: Ein Abbruch mittendrin lässt
# keine halbe Datei zurück.
write_release() {
  local file="$1"
  printf 'FLOVU_APP_IMAGE=%s\nFLOVU_OPS_IMAGE=%s\nFLOVU_BACKUP_IMAGE=%s\n' "$2" "$3" "$4" >"$file.tmp"
  mv -f -- "$file.tmp" "$file"
}

# Compose mit der Server-Umgebungsdatei und der Release-Datei, die spätere gewinnt. Die Sperre (fd 9) geht
# nicht an Docker weiter: Ein Hilfsprozess, der länger lebt, hielte sie sonst fest.
dc() {
  local release="$1"
  shift
  docker compose -f "$COMPOSE_FILE_PATH" --env-file "$ENV_FILE" --env-file "$release" "$@" 9>&-
}

# Lebenszeichen durch den Türsteher, nicht über die Ports des Rechners (ohne userland-proxy wäre Loopback
# kein verlässlicher Weg, ADR 0061). Gefragt wird im Container des Türstehers an seinem eigenen Eingang,
# unter dem öffentlichen Rechnernamen, damit Host-Regel und SNI greifen; Compose bildet den Namen dort auf
# 127.0.0.1 ab. Das Zertifikat prüft hier niemand: Es geht um den Weg bis zum Programm. Den Namen setzt erst
# die Shell im Container ein, so steht er weder in der Ausgabe noch in der Prozessliste des Rechners.
health_once() {
  dc "$1" exec -T proxy sh -c \
    'exec wget -q -T 5 -O /dev/null --no-check-certificate "https://${FLOVU_PUBLIC_HOST:?}:8443/api/health"' \
    >/dev/null 2>&1
}

healthy() {
  local release="$1" deadline=$((SECONDS + WAIT_SECONDS))
  until health_once "$release"; do
    ((SECONDS >= deadline)) && return 1
    sleep 2
  done
}

# Startet die Dienste einer Fassung, wartet auf gesund und prüft das Lebenszeichen.
start_release() {
  dc "$1" up -d --wait --wait-timeout "$WAIT_SECONDS" >/dev/null 2>&1 && healthy "$1"
}

# Eine Zeile je Lauf in deploy.log.
log_line() {
  now
  printf '%s %s %s app=%s ops=%s backup=%s migrations=%s\n' "$NOW" "$1" "$2" "$3" "$4" "$5" "$6" \
    >>"$STATE_DIR/deploy.log"
}

# Migrationen, die seit dem letzten gelungenen Lauf mit dieser Fassung angewandt wurden — auch von
# gescheiterten Läufen danach: Ihr Umbau bleibt, auch wenn ihr Programm nie lief. Ergebnis in SINCE; war
# die Zahl eines dieser Läufe unbekannt, ist SINCE_UNKNOWN 1 (die Datenbank könnte umgebaut sein).
migrations_since() {
  local app="$1" ops="$2" backup="$3" line sum=0 unknown=0
  local log="$STATE_DIR/deploy.log"
  local pattern='^[^ ]+ (deploy|rollback) (ok|fehler) app=([^ ]+) ops=([^ ]+) backup=([^ ]+) migrations=([0-9]{1,6}|unbekannt)$'
  if [[ -f "$log" ]]; then
    while IFS= read -r line || [[ -n "$line" ]]; do
      [[ "$line" =~ $pattern ]] || continue
      if [[ "${BASH_REMATCH[2]}" == ok && "${BASH_REMATCH[3]}" == "$app" &&
        "${BASH_REMATCH[4]}" == "$ops" && "${BASH_REMATCH[5]}" == "$backup" ]]; then
        sum=0
        unknown=0
      elif [[ "${BASH_REMATCH[1]}" == deploy && "${BASH_REMATCH[6]}" == unbekannt ]]; then
        unknown=1
      elif [[ "${BASH_REMATCH[1]}" == deploy ]]; then
        sum=$((sum + 10#${BASH_REMATCH[6]}))
      fi
    done <"$log"
  fi
  SINCE="$sum"
  SINCE_UNKNOWN="$unknown"
}
