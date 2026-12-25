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
# `<repo>@sha256:<64 hex>`, wahlweise mit Registry samt Port davor; kein Tag, kein anderes Verfahren. Beginnt nie mit
# einem Strich, den Docker für einen Schalter hielte.
IMAGE_PATTERN='^([a-z0-9][a-z0-9.-]*(:[0-9]+)?/)?[a-z0-9]+([._/-][a-z0-9]+)*@sha256:[0-9a-f]{64}$'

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

# Name, Zugang und Schlüssel des Betreiber-Bereichs (ADR 0071) in Form, bevor deploy.sh eine neue oder rollback.sh die
# vorige Fassung startet: Ohne sie startet das Programm nicht. Die Meldungen nennen nur Feldnamen und Dateinamen, nie Werte.
OPERATOR_LABEL='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
OPERATOR_PASSWORD_PATTERN='^[A-Za-z0-9._~:/?&=%+@,-]{32,200}$'
OPERATOR_TOTP_KEY_PATTERN='^[A-Za-z0-9_-]{43}$'
OPERATOR_GUIDE='docs/betrieb-betreiber-bereich.md, Schritt 2'
OPERATOR_WARNINGS=0

# Was der Start jeder Fassung braucht: Betreiber-Name in server.env, Passwort und Schlüssel in app.env in ihrer Form.
check_operator_start() {
  local public
  field_of "$ENV_FILE" FLOVU_PUBLIC_HOST
  public="$FIELD_VALUE"
  field_of "$ENV_FILE" FLOVU_OPERATOR_HOST
  ((FIELD_COUNT == 1)) && [[ -n "$FIELD_VALUE" ]] ||
    die "FLOVU_OPERATOR_HOST fehlt in der Server-Umgebungsdatei (server.env) oder steht mehrfach da ($OPERATOR_GUIDE)."
  [[ "$FIELD_VALUE" =~ ^$OPERATOR_LABEL(\.$OPERATOR_LABEL)+$ && ! "$FIELD_VALUE" =~ ^[0-9.]+$ &&
    "$FIELD_VALUE" != *.localhost && "$FIELD_VALUE" != "$public" ]] ||
    die "FLOVU_OPERATOR_HOST in server.env ist kein eigener Rechnername (klein, mit Punkt, nicht .localhost, verschieden von FLOVU_PUBLIC_HOST)."

  field_of "$ENV_FILE" FLOVU_SECRETS_DIR
  OPERATOR_SECRETS="$FIELD_VALUE"
  [[ -n "$OPERATOR_SECRETS" && -f "$OPERATOR_SECRETS/app.env" && -r "$OPERATOR_SECRETS/app.env" ]] ||
    die 'app.env im Ordner FLOVU_SECRETS_DIR fehlt oder ist nicht lesbar.'
  field_of "$OPERATOR_SECRETS/app.env" FLOVU_OPERATOR_PASSWORD
  ((FIELD_COUNT == 1)) && [[ "$FIELD_VALUE" =~ $OPERATOR_PASSWORD_PATTERN ]] ||
    die "FLOVU_OPERATOR_PASSWORD in app.env fehlt, ist leer, steht mehrfach da oder hat nicht die Form eines erzeugten Passworts ($OPERATOR_GUIDE)."
  field_of "$OPERATOR_SECRETS/app.env" FLOVU_OPERATOR_TOTP_KEY
  ((FIELD_COUNT == 1)) && [[ "$FIELD_VALUE" =~ $OPERATOR_TOTP_KEY_PATTERN ]] ||
    die "FLOVU_OPERATOR_TOTP_KEY in app.env fehlt, ist leer, steht mehrfach da oder ist nicht 32 Byte in base64url ohne = ($OPERATOR_GUIDE)."
  FIELD_VALUE=''
}

# Das Programm meldet sich mit dem Passwort aus app.env an; gesetzt wurde die Rolle mit dem aus db.env. Ohne lesbare
# db.env startet die Datenbank nicht, und der Vergleich ließe sich nicht prüfen: immer Abbruch. Ein abweichendes oder
# fehlendes Passwort in db.env bricht ab, mit `warn` als Argument (Rückroll) wird es laut gewarnt und in
# OPERATOR_WARNINGS gezählt: Es trifft nur den Betreiber-Bereich, die Restaurants sollen zurückkommen. Nach
# check_operator_start.
check_operator_db_password() {
  local mode="${1:-}" password problem=''
  [[ -f "$OPERATOR_SECRETS/db.env" && -r "$OPERATOR_SECRETS/db.env" ]] ||
    die 'db.env im Ordner FLOVU_SECRETS_DIR fehlt oder ist nicht lesbar; ohne sie startet die Datenbank nicht, und das Passwort der Betreiber-Rolle lässt sich nicht abgleichen.'
  field_of "$OPERATOR_SECRETS/db.env" FLOVU_OPERATOR_PASSWORD
  password="$FIELD_VALUE"
  if ((FIELD_COUNT != 1)); then
    problem="FLOVU_OPERATOR_PASSWORD in db.env fehlt oder steht mehrfach da ($OPERATOR_GUIDE)."
  else
    field_of "$OPERATOR_SECRETS/app.env" FLOVU_OPERATOR_PASSWORD
    [[ "$FIELD_VALUE" == "$password" ]] ||
      problem="FLOVU_OPERATOR_PASSWORD in app.env stimmt nicht mit dem in db.env überein ($OPERATOR_GUIDE)."
  fi
  password=''
  FIELD_VALUE=''
  [[ -z "$problem" ]] && return 0
  [[ "$mode" == warn ]] || die "$problem"
  warn "Betreiber-Bereich: $problem Der Rückroll geht weiter; ohne passendes Passwort kommt nur der Betreiber-Bereich nicht an die Datenbank."
  OPERATOR_WARNINGS=$((OPERATOR_WARNINGS + 1))
}

# Vor dem Start einer neuen Fassung (deploy.sh): alles streng. Die Erlaubnisliste prüft deploy.sh eigens
# (check_operator_allow, check_operator_allow_compose).
check_operator_settings() {
  check_operator_start
  check_operator_db_password
}

# Vor dem Start der vorigen Fassung (rollback.sh): wie deploy.sh, nur der Passwort-Abgleich mit db.env warnt. Die
# Erlaubnisliste bleibt hart: `up` kann den Türsteher mit der geänderten server.env neu erstellen. Den Abgleich mit
# Compose ruft rollback.sh danach eigens auf.
check_operator_settings_for_rollback() {
  check_operator_start
  check_operator_allow
  check_operator_db_password warn
}

# Ein Eintrag der Erlaubnisliste: IPv4 oder IPv6 mit Präfix, so wie Traefik ihn als CIDR annimmt (keine führende Null
# im IPv4-Teil, höchstens ein `::`, Gruppen mit ein bis vier Hex-Ziffern). Rückgabe 0: gut, 1: keine CIDR, 2: Präfix zu
# weit, 3: IPv4 in IPv6-Schreibweise. Mindest-Präfix IPv4 /24, IPv6 /48: Ein vertipptes `/3` statt `/32` oder ein `/0`
# öffnete den Betreiber-Namen still für alle; „alle erlaubt“ gibt es nur über die fehlende Zeile. Beginnt eine IPv6 mit
# 80 Null-Bits und `ffff` (`::ffff:…`, gleich in welcher Schreibweise, auch mit IPv4 in Punktschreibweise am Ende),
# wertet der Türsteher (Go, net.IPNet) sie als IPv4: `::ffff:0:0/96` wäre `0.0.0.0/0`, und das IPv6-Präfix sagte nichts.
# Solche Einträge gibt es deshalb nicht, gleich welches Präfix; IPv4 wird direkt eingetragen.
OPERATOR_ALLOW_OCTET='(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])'
OPERATOR_ALLOW_V4="^$OPERATOR_ALLOW_OCTET(\\.$OPERATOR_ALLOW_OCTET){3}/(3[0-2]|[12][0-9]|[0-9])\$"
OPERATOR_ALLOW_V6_PREFIX='/(12[0-8]|1[01][0-9]|[1-9][0-9]|[0-9])$'
OPERATOR_ALLOW_V6="^([0-9a-fA-F:]+)$OPERATOR_ALLOW_V6_PREFIX"
OPERATOR_ALLOW_V6_DOTTED="^([0-9a-fA-F:]*:)$OPERATOR_ALLOW_OCTET(\\.$OPERATOR_ALLOW_OCTET){3}$OPERATOR_ALLOW_V6_PREFIX"
OPERATOR_ALLOW_MIN_V4=24
OPERATOR_ALLOW_MIN_V6=48
allow_entry_ok() {
  local entry="$1" address dotted=0 left right group zero=1 i
  local -a groups=() head=() tail=()
  if [[ "$entry" =~ $OPERATOR_ALLOW_V4 ]]; then
    ((${entry##*/} >= OPERATOR_ALLOW_MIN_V4)) || return 2
    return 0
  fi
  if [[ "$entry" =~ $OPERATOR_ALLOW_V6_DOTTED ]]; then
    # Die IPv4 am Ende zählt als zwei Gruppen; gebraucht nur, um `::ffff:` zu erkennen, sonst keine CIDR für diese Liste.
    address="${BASH_REMATCH[1]}0:0"
    dotted=1
  elif [[ "$entry" =~ $OPERATOR_ALLOW_V6 ]]; then
    address="${BASH_REMATCH[1]}"
  else
    return 1
  fi
  [[ "$address" == *:* ]] || return 1
  # Die Bash zerlegt ein `:` am Anfang in ein leeres Feld, eines am Ende gar nicht; deshalb eigens geprüft.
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
  ((${entry##*/} >= OPERATOR_ALLOW_MIN_V6)) || return 2
}

# Erlaubnisliste des Betreiber-Namens (ADR 0071 Nachtrag 2026-12-11) in server.env, bevor der Türsteher neu entsteht —
# in deploy.sh, rollback.sh und recreate-proxy.sh gleich hart: Ein Abbruch hier startet nichts. Fehlt die Zeile, lässt
# Compose alle zu. Steht sie da, genau einmal als `FLOVU_OPERATOR_ALLOW=<liste>` am Zeilenanfang ohne Anführungszeichen,
# eine Liste von CIDR-Einträgen, durch Kommas getrennt, nur aus 0-9, a-f, A-F, `.`, `:`, `/` und `,`, jeder mit
# Mindest-Präfix (allow_entry_ok). Jede andere Form liest Compose anders als dieses Skript (Anführungszeichen weg,
# `export`, bei doppelter Zeile die letzte, Werte über mehrere Zeilen); geprüft wäre sonst nicht, was der Türsteher
# bekommt. Diese Regeln liefern verständliche Meldungen; was Compose am Ende wirklich liest, gleicht
# check_operator_allow_compose ab. Der Wert wird nie gezeigt; Adressen sind Personendaten. Ergebnis in
# OPERATOR_ALLOW_ENTRIES (0: keine Zeile, alle erlaubt).
OPERATOR_ALLOW_SPAN="^[[:space:]]*(export[[:space:]]+)?[A-Za-z_][A-Za-z0-9_.-]*[[:space:]]*[=:][[:space:]]*([\"'])(.*)\$"
OPERATOR_ALLOW_DQ_CLOSED='^([^"\\]|\\.)*"'
allow_problem() {
  FIELD_VALUE=''
  die "FLOVU_OPERATOR_ALLOW in server.env: $1 (docs/betrieb-ernstfall.md, Abschnitt 10). Wert nicht gezeigt. Nichts gestartet; die Zeile berichtigen oder löschen (ohne Zeile sind alle Adressen erlaubt), dann den Befehl noch einmal."
}
check_operator_allow() {
  local name=FLOVU_OPERATOR_ALLOW line number=0 mentions=0 entry result
  OPERATOR_ALLOW_ENTRIES=0
  while IFS= read -r line || [[ -n "$line" ]]; do
    number=$((number + 1))
    [[ "$line" =~ ^[[:space:]]*# ]] && continue
    [[ "$line" == *"$name"* ]] && mentions=$((mentions + 1))
    if [[ "$line" =~ $OPERATOR_ALLOW_SPAN ]]; then
      if [[ "${BASH_REMATCH[2]}" == "'" ]]; then
        [[ "${BASH_REMATCH[3]}" == *"'"* ]] || allow_problem "Zeile $number trägt einen Wert in Anführungszeichen über mehrere Zeilen; Compose liest die Datei dann anders als dieses Skript"
      else
        [[ "${BASH_REMATCH[3]}" =~ $OPERATOR_ALLOW_DQ_CLOSED ]] || allow_problem "Zeile $number trägt einen Wert in Anführungszeichen über mehrere Zeilen; Compose liest die Datei dann anders als dieses Skript"
      fi
    fi
  done <"$ENV_FILE"
  field_of "$ENV_FILE" "$name"
  ((mentions == FIELD_COUNT)) || allow_problem "steht nicht in der Form $name=<Liste> am Zeilenanfang (ohne export, ohne Leerzeichen)"
  ((FIELD_COUNT == 0)) && return 0
  ((FIELD_COUNT == 1)) || allow_problem 'steht mehrfach da; eine Zeile behalten'
  [[ "$FIELD_VALUE" != *$'\r'* ]] ||
    allow_problem 'die Zeile endet mit einem Windows-Zeilenende (Zeichen CR); server.env mit Unix-Zeilenenden speichern'
  [[ "$FIELD_VALUE" =~ ^[0-9a-fA-F.:/,]+$ && "$FIELD_VALUE" != ,* && "$FIELD_VALUE" != *, && "$FIELD_VALUE" != *,,* ]] ||
    allow_problem 'ist leer oder enthält andere Zeichen als 0-9, a-f, A-F, Punkt, Doppelpunkt, Schrägstrich und Komma (keine Anführungszeichen)'
  local IFS=,
  for entry in $FIELD_VALUE; do
    result=0
    allow_entry_ok "$entry" || result=$?
    case "$result" in
      0) ;;
      2) allow_problem "Eintrag $((OPERATOR_ALLOW_ENTRIES + 1)): Präfix zu weit (erlaubt IPv4 ab /$OPERATOR_ALLOW_MIN_V4, IPv6 ab /$OPERATOR_ALLOW_MIN_V6; alle Adressen nur ohne die Zeile)" ;;
      3) allow_problem "Eintrag $((OPERATOR_ALLOW_ENTRIES + 1)): IPv4 in IPv6-Schreibweise nicht erlaubt, IPv4 direkt eintragen" ;;
      *) allow_problem "Eintrag $((OPERATOR_ALLOW_ENTRIES + 1)) ist keine Adresse mit Präfix (CIDR, etwa /32 oder /64)" ;;
    esac
    OPERATOR_ALLOW_ENTRIES=$((OPERATOR_ALLOW_ENTRIES + 1))
  done
  FIELD_VALUE=''
}

# Das Netz unter den Form-Regeln von check_operator_allow: Die Skripte lesen server.env zeilenweise, Compose mit eigenem
# Parser (Anführungszeichen über mehrere Zeilen, Rückstriche, BOM, `export`, doppelte Zeilen). Statt ihn nachzubauen,
# wird Compose selbst gefragt, welchen Wert der Türsteher bekäme — mit derselben Aufstellung und denselben `--env-file`
# wie beim Start (dc), nur der Dienst proxy, als JSON. Er muss genau der geprüfte sein, ohne Zeile genau die Vorgabe der
# Aufstellung. Beide bestehen nur aus 0-9, a-f, A-F, `.`, `:`, `/` und `,`, die JSON nie umschreibt: Gleicher roher
# JSON-Text heißt gleicher Wert, und ein Anführungszeichen oder Rückstrich im Wert von Compose macht ihn ungleich. Die
# Zeile muss genau einmal in der Ausgabe stehen. Die Ausgabe enthält alle Einstellungen, auch Geheimnisse: Sie bleibt in
# einer Variablen, wird nie gezeigt und nie in eine Datei geschrieben. Nach check_operator_allow und check_compose_config.
OPERATOR_ALLOW_DEFAULT='0.0.0.0/0,::/0'
OPERATOR_ALLOW_JSON='^[[:space:]]*"FLOVU_OPERATOR_ALLOW":[[:space:]]*"(.*)",?$'
check_operator_allow_compose() {
  local release="$1" out='' line expected found=0 same=0
  field_of "$ENV_FILE" FLOVU_OPERATOR_ALLOW
  expected="$FIELD_VALUE"
  ((FIELD_COUNT > 0)) || expected="$OPERATOR_ALLOW_DEFAULT"
  FIELD_VALUE=''
  if ! out="$(dc "$release" config --format json proxy 2>/dev/null)"; then
    out=''
    die 'FLOVU_OPERATOR_ALLOW: Compose nannte den Wert für den Türsteher nicht (config --format json proxy gescheitert; Ausgabe nicht gezeigt). Nichts gestartet.'
  fi
  while IFS= read -r line; do
    line="${line%$'\r'}"
    if [[ "$line" =~ $OPERATOR_ALLOW_JSON ]]; then
      found=$((found + 1))
      [[ "${BASH_REMATCH[1]}" == "$expected" ]] && same=1
    fi
  done <<<"$out"
  out=''
  line=''
  expected=''
  ((found == 1 && same == 1)) ||
    die 'FLOVU_OPERATOR_ALLOW in server.env: Docker liest die Zeile anders als geprüft; server.env um diese Zeile herum ansehen (Anführungszeichen, Rückstriche, unsichtbare Zeichen). Werte nicht gezeigt. Nichts gestartet; berichtigen oder die Zeile löschen (ohne Zeile sind alle Adressen erlaubt), dann den Befehl noch einmal (docs/betrieb-ernstfall.md, Abschnitt 10).'
}

# Stand der Erlaubnisliste für die Abschlussausgabe, nach check_operator_allow: nur die Zahl der Einträge, nie die Einträge.
# Ein vertippter Feldname zeigt sich so als „nicht gesetzt“.
say_operator_allow_state() {
  local where='(FLOVU_OPERATOR_ALLOW in server.env)'
  if ((OPERATOR_ALLOW_ENTRIES == 0)); then
    say "Erlaubnisliste des Betreiber-Namens: nicht gesetzt, alle Adressen erlaubt $where."
  elif ((OPERATOR_ALLOW_ENTRIES == 1)); then
    say "Erlaubnisliste des Betreiber-Namens: gesetzt, 1 Eintrag $where, Wert nicht gezeigt."
  else
    say "Erlaubnisliste des Betreiber-Namens: gesetzt, $OPERATOR_ALLOW_ENTRIES Einträge $where, Werte nicht gezeigt."
  fi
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
# nicht an Docker weiter: Ein Hilfsprozess, der länger lebt, hielte sie sonst fest; ebenso fd 8 (begin_switch).
dc() {
  local release="$1"
  shift
  docker compose -f "$COMPOSE_FILE_PATH" --env-file "$ENV_FILE" --env-file "$release" "$@" 8>&- 9>&-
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

# Startprobe des Betreiber-Zugangs (apps/api/src/operator/db-probe.ts) aus dem Protokoll des Programms: Sie verweigert
# den Start nicht, weil die Restaurants diesen Zugang nicht brauchen; ihre Zeile läse sonst niemand. Ergebnis in
# OPERATOR_PROBE (`reachable`, `unreachable` oder leer, wenn keine Zeile kam), dazu OPERATOR_SQLSTATE (fünf Zeichen
# oder leer). Es zählt die letzte Zeile: Ein Container, der neu startete, trägt auch die früheren. Gelesen werden nur
# der Ereignisname und der SQLSTATE; das Protokoll selbst wird nie gezeigt. Die Probe läuft erst nach dem Lauschen,
# deshalb wird eine kurze Weile gewartet.
operator_probe() {
  local release="$1" out line wait=$((WAIT_SECONDS < 30 ? WAIT_SECONDS : 30))
  local deadline=$((SECONDS + wait))
  OPERATOR_PROBE=''
  OPERATOR_SQLSTATE=''
  while true; do
    out="$(dc "$release" logs --no-color --no-log-prefix app 2>/dev/null)" || out=''
    while IFS= read -r line; do
      if [[ "$line" =~ \"event\":\"server\.operator_db_(reachable|unreachable)\" ]]; then
        OPERATOR_PROBE="${BASH_REMATCH[1]}"
        OPERATOR_SQLSTATE=''
        if [[ "$line" =~ \"sqlstate\":\"([0-9A-Z]{5})\" ]]; then OPERATOR_SQLSTATE="${BASH_REMATCH[1]}"; fi
      fi
    done <<<"$out"
    if [[ -n "$OPERATOR_PROBE" ]] || ((SECONDS >= deadline)); then return 0; fi
    sleep 2
  done
}

# Eine Zeile je Lauf in deploy.log; ihre Zeit steht danach in LOGGED_AT (für state_line). Ende 1, wenn sie nicht
# geschrieben ist; die Meldung der Bash dazu nennte den Pfad.
log_line() {
  now
  { printf '%s %s %s app=%s ops=%s backup=%s migrations=%s\n' "$NOW" "$1" "$2" "$3" "$4" "$5" "$6" \
    >>"$STATE_DIR/deploy.log"; } 2>/dev/null || return 1
  LOGGED_AT="$NOW"
}

# Zeile eines gescheiterten Laufs. Lässt sie sich nicht schreiben, geht der Lauf weiter: Rückfall und Meldung sind
# wichtiger als das Protokoll.
log_failure() {
  log_line "$1" fehler "$2" "$3" "$4" "$5" ||
    warn 'Zeile in deploy.log nicht geschrieben (Platte voll?).'
}

# Merkdatei für das Umschalten: Zwischen dem Start der Container und ihrem Eintrag in release.env und deploy.log kann ein
# Lauf abbrechen (Signal, volle Platte); die Zustandsdateien nennen dann noch die alte Fassung, ohne sich zu
# widersprechen. Solange die Datei liegt, nennt status.sh keinen Stand. Eine Zeile: Zeit, Art, die drei Images.
SWITCH_PATTERN='^([^ ]+) (deploy|rollback) app=([^ ]+) ops=([^ ]+) backup=([^ ]+)$'

# Vor dem Start, Argumente wie bei log_line ohne Ergebnis und Zahl. Ende 1: nicht geschrieben, dann darf nichts starten.
begin_switch() {
  local file="$STATE_DIR/release.switching"
  now
  { printf '%s %s app=%s ops=%s backup=%s\n' "$NOW" "$1" "$2" "$3" "$4" >"$file.tmp" &&
    mv -f -- "$file.tmp" "$file"; } 2>/dev/null || return 1
  # Ein Signal trifft meist, während ein Docker-Aufruf mit stummer Fehlerausgabe läuft; fd 8 hält die echte.
  exec 8>&2
  trap switch_unfinished EXIT
}

# Sobald wieder feststeht, was läuft: neue Fassung eingetragen, bisherige wieder gestartet oder alles angehalten.
end_switch() {
  rm -f -- "$STATE_DIR/release.switching"
}

switch_unfinished() {
  [[ -e "$STATE_DIR/release.switching" ]] || return 0
  warn 'Wechsel der Fassung nicht abgeschlossen; welche läuft, ist offen. Nicht zurückrollen; Jarvis Bescheid sagen.' 2>&8
}

# Eine Zeile in deploy.log, wie log_line sie schreibt: Zeit, Art, Ergebnis, die drei Images, Migrationen.
LOG_LINE_PATTERN='^([^ ]+) (deploy|rollback) (ok|fehler) app=([^ ]+) ops=([^ ]+) backup=([^ ]+) migrations=([0-9]{1,6}|unbekannt)$'

# Die Zeile, mit der deploy.sh und rollback.sh nach Erfolg enden und status.sh den Stand nennt: Art (`deploy` oder
# `rollback`), Zeit und Images genau wie in der Zeile in deploy.log, keine zweite Quelle. Ohne Uhrzeit davor, damit sie
# unter den übrigen Zeilen auffällt und sich als Ganzes kopieren lässt.
state_line() {
  local kind=Auslieferung
  [[ "$1" == rollback ]] && kind='Rückweg'
  printf 'Stand: %s %s app=%s ops=%s backup=%s\n' "$kind" "$2" "$3" "$4" "$5"
}

# Dieselbe Stelle, solange der Wechsel nicht abgeschlossen ist: Argument ist die Zeile der Merkdatei.
open_state_line() {
  local kind=Auslieferung
  if [[ ! "$1" =~ $SWITCH_PATTERN ]]; then
    printf '%s\n' 'Stand: offen'
    return 0
  fi
  [[ "${BASH_REMATCH[2]}" == rollback ]] && kind='Rückweg'
  printf 'Stand: offen seit %s: %s auf app=%s ops=%s backup=%s\n' \
    "${BASH_REMATCH[1]}" "$kind" "${BASH_REMATCH[3]}" "${BASH_REMATCH[4]}" "${BASH_REMATCH[5]}"
}

# Migrationen, die seit dem letzten gelungenen Lauf mit dieser Fassung angewandt wurden — auch von
# gescheiterten Läufen danach: Ihr Umbau bleibt, auch wenn ihr Programm nie lief. Ergebnis in SINCE; war
# die Zahl eines dieser Läufe unbekannt, ist SINCE_UNKNOWN 1 (die Datenbank könnte umgebaut sein).
migrations_since() {
  local app="$1" ops="$2" backup="$3" line sum=0 unknown=0
  local log="$STATE_DIR/deploy.log"
  if [[ -f "$log" ]]; then
    while IFS= read -r line || [[ -n "$line" ]]; do
      [[ "$line" =~ $LOG_LINE_PATTERN ]] || continue
      if [[ "${BASH_REMATCH[3]}" == ok && "${BASH_REMATCH[4]}" == "$app" &&
        "${BASH_REMATCH[5]}" == "$ops" && "${BASH_REMATCH[6]}" == "$backup" ]]; then
        sum=0
        unknown=0
      elif [[ "${BASH_REMATCH[2]}" == deploy && "${BASH_REMATCH[7]}" == unbekannt ]]; then
        unknown=1
      elif [[ "${BASH_REMATCH[2]}" == deploy ]]; then
        sum=$((sum + 10#${BASH_REMATCH[7]}))
      fi
    done <"$log"
  fi
  SINCE="$sum"
  SINCE_UNKNOWN="$unknown"
}

# Docker ohne Compose. fd 8 und 9 gehen wie bei dc nicht mit.
dk() {
  docker "$@" 8>&- 9>&-
}

# --- Alte Fassungen aufräumen (nur deploy.sh, nur nach Erfolg) ----------------------------------------------------------

# Behalten werden die laufende Fassung, die vorige (Rückweg) und eine davor.
KEEP_RELEASES=3
CLEANUP_WARNED=0

cleanup_skipped() {
  warn "Aufräumen übersprungen: $1; nichts gelöscht. Die Auslieferung gilt. Alte Fassungen bei Bedarf von Hand (docs/betrieb-notfallplan.md, Fall D)."
  CLEANUP_WARNED=1
}

# Entfernt die Images älterer Fassungen: Argumente sind die drei Images der neuen Fassung, dahinter die der vorigen, falls
# es eine gibt. Die Reihenfolge kommt nur aus deploy.log, jüngste Zeile zuerst: Erfolgreiche Läufe (auch Rückwege) zählen
# als Fassung, bis drei verschiedene beisammen sind; was erst in älteren Zeilen steht (auch gescheiterte Läufe), ist alt.
# Ist eine Zeile nicht in der Form von log_line, nennt sie ein Image in fremder Form (etwa ohne Digest), ist die neue
# Fassung nicht die jüngste oder die vorige nicht unter den drei, wird nichts gelöscht. Nur Images aus deploy.log kommen
# in Frage, also nie fremde (Datenbank, Türsteher); nie eines, das ein Container benutzt (nach Name; mit dem
# containerd-Bildspeicher auch nach Kennung, dort ist sie der Digest), und nie mit Zwang — Docker lehnt dann selbst ab.
# Endet immer mit 0: Ein Fehler hier ändert nichts an der Auslieferung, er steht als Warnung da
# (CLEANUP_WARNED=1). Die Ausgabe von Docker bleibt ungezeigt; ausgewertet wird nur, ob ein Container im Weg ist.
clean_old_images() {
  local log="$STATE_DIR/deploy.log" line ref status release id name out reason found i count=0 removed=0
  local -a lines=() images=() order=() candidates=() present=() ids=()
  local -A seen=() keep=() recent=() old=() listed=() used=()
  CLEANUP_WARNED=0
  for ref in "$@"; do keep["$ref"]=1; done

  if ! mapfile -t lines 2>/dev/null <"$log"; then
    cleanup_skipped 'deploy.log nicht lesbar'
    return 0
  fi
  for ((i = ${#lines[@]} - 1; i >= 0; i--)); do
    if [[ ! "${lines[i]}" =~ $LOG_LINE_PATTERN ]]; then
      cleanup_skipped "deploy.log, Zeile $((i + 1)) hat eine unbekannte Form"
      return 0
    fi
    status="${BASH_REMATCH[3]}"
    images=("${BASH_REMATCH[4]}" "${BASH_REMATCH[5]}" "${BASH_REMATCH[6]}")
    for ref in "${images[@]}"; do
      if [[ ! "$ref" =~ $IMAGE_PATTERN ]]; then
        cleanup_skipped "deploy.log, Zeile $((i + 1)) nennt ein Image in fremder Form"
        return 0
      fi
    done
    if ((count >= KEEP_RELEASES)); then
      for ref in "${images[@]}"; do old["$ref"]=1; done
      continue
    fi
    for ref in "${images[@]}"; do recent["$ref"]=1; done
    release="${images[*]}"
    if [[ "$status" == ok && -z "${seen[$release]+x}" ]]; then
      seen["$release"]=1
      order+=("$release")
      count=$((count + 1))
    fi
  done

  for ref in "${!old[@]}"; do
    if [[ -z "${keep[$ref]+x}" && -z "${recent[$ref]+x}" ]]; then candidates+=("$ref"); fi
  done
  if ((${#candidates[@]} == 0)); then
    say 'Aufräumen: keine alten Fassungen zu entfernen.'
    return 0
  fi

  if [[ "${order[0]:-}" != "$1 $2 $3" ]]; then
    cleanup_skipped 'deploy.log nennt als jüngste erfolgreiche Fassung nicht die neue'
    return 0
  fi
  if (($# == 6)); then
    found=0
    for release in "${order[@]}"; do
      if [[ "$release" == "$4 $5 $6" ]]; then found=1; fi
    done
    if ((found == 0)); then
      cleanup_skipped "deploy.log führt die vorige Fassung (release.previous.env) nicht unter den $KEEP_RELEASES jüngsten"
      return 0
    fi
  fi

  if ! out="$(dk image ls --digests --no-trunc --format '{{.Repository}}@{{.Digest}}' 2>/dev/null)"; then
    cleanup_skipped 'Docker nannte die Images nicht (image ls gescheitert)'
    return 0
  fi
  while IFS= read -r line; do
    line="${line%$'\r'}"
    if [[ -n "$line" ]]; then listed["$line"]=1; fi
  done <<<"$out"
  for ref in "${candidates[@]}"; do
    if [[ -n "${listed[$ref]+x}" ]]; then present+=("$ref"); fi
  done
  if ((${#present[@]} == 0)); then
    say 'Aufräumen: keine alten Fassungen zu entfernen.'
    return 0
  fi

  if ! out="$(dk container ls -aq --no-trunc 2>/dev/null)"; then
    cleanup_skipped 'Docker nannte die Container nicht (container ls gescheitert)'
    return 0
  fi
  while IFS= read -r line; do
    line="${line%$'\r'}"
    if [[ -n "$line" ]]; then ids+=("$line"); fi
  done <<<"$out"
  if ((${#ids[@]} > 0)); then
    if ! out="$(dk container inspect --format '{{.Image}} {{.Config.Image}}' "${ids[@]}" 2>/dev/null)"; then
      cleanup_skipped 'Docker nannte nicht, welche Images die Container benutzen (container inspect gescheitert)'
      return 0
    fi
    while IFS=' ' read -r id name _; do
      if [[ -n "$id" ]]; then used["$id"]=1; fi
      name="${name%$'\r'}"
      if [[ -n "$name" ]]; then used["$name"]=1; fi
    done <<<"$out"
  fi

  mapfile -t present < <(printf '%s\n' "${present[@]}" | sort)
  for ref in "${present[@]}"; do
    if [[ -n "${used[${ref##*@}]+x}" || -n "${used[$ref]+x}" ]]; then
      say "Aufräumen: $ref bleibt, ein Container benutzt es."
      continue
    fi
    if out="$(dk image rm -- "$ref" 2>&1)"; then
      say "Aufräumen: entfernt $ref"
      removed=$((removed + 1))
      continue
    fi
    reason='Docker lehnte ab, Meldung nicht gezeigt'
    if [[ "$out" == *conflict* || "$out" == *"being used"* ]]; then reason='ein Container benutzt es noch'; fi
    warn "Aufräumen: $ref nicht entfernt ($reason). Die Auslieferung gilt."
    CLEANUP_WARNED=1
  done
  out=''
  say "Aufräumen: $removed Image(s) alter Fassungen entfernt; behalten: die laufende Fassung, die vorige und eine davor."
}
