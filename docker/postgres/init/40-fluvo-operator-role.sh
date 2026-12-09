#!/usr/bin/env bash
# Rolle des Betreiber-Bereichs (ADR 0069 A). Läuft beim ersten Start mit leerem Datenverzeichnis nach
# 20-fluvo-roles.sh, das die Datenbank anlegt, und nach 30-fluvo-backup-role.sh, wo es eingebunden ist (die
# Sicherungs-Probe bindet 30 nicht ein); für eine bestehende Instanz startet der Betreiber es einmal von Hand im
# Datenbank-Container (dort als Superuser `postgres`), BEVOR die Migration mit den Betreiber-Tabellen
# eingespielt wird — sie vergibt dieser Rolle Rechte und Policies und scheitert, wenn es sie nicht gibt (der
# Umbau-Läufer prüft das vorher und bricht mit „Abbruch: Rolle … fehlt“ ab). Aus der Geheimnis-Datei db.env wird
# nur das Passwort gelesen, in einer Subshell, damit es danach nicht in der Shell bleibt; nie eintippen, nie als
# Wert auf die Befehlszeile (`-e NAME` ohne Wert reicht die Variable nur durch):
#   ( export FLOVU_OPERATOR_PASSWORD="$(sed -n 's/^FLOVU_OPERATOR_PASSWORD=//p' "$FLOVU_SECRETS_DIR/db.env")"
#     docker compose exec -T -e FLOVU_OPERATOR_PASSWORD db bash -s < docker/postgres/init/40-fluvo-operator-role.sh )
# Auf dem Server mit denselben Angaben `-f … --env-file …` wie deploy.sh. Wiederholbar: legt die Rolle an, falls
# sie fehlt, und setzt sonst alle Eigenschaften genau so.
#
# Die Rolle `fluvo_operator`:
#   - darf sich anmelden, aber die Zeilen-Sicherheit nicht umgehen (NOBYPASSRLS): Was sie sieht, regeln
#     Policies, die nur für sie gelten;
#   - erbt nichts und ist Mitglied von nichts (NOINHERIT, keine Mitgliedschaften), damit sie nie über
#     eine andere Rolle an Restaurant-Daten kommt;
#   - legt nichts an: kein Superuser, keine Datenbanken oder Rollen, keine Replikation, Eigentümer von
#     nichts. Von hier bekommt sie nur CONNECT auf die Datenbank und USAGE auf das Schema; Tabellenrechte
#     vergeben ausschließlich die Migrationen;
#   - hält höchstens drei Verbindungen: zwei für den Pool des Betreiber-Bereichs, eine für einen Handgriff.
#     Mehr nimmt sie den Restaurants nie vom Verbindungsbudget der Datenbank.
#
# Der Name steht fest: Migrationen nennen `fluvo_operator` in Rechten und Policies wörtlich. Ein anderer Wert in
# FLOVU_OPERATOR_USER bricht ab, statt eine fremde Rolle umzubauen.
#
# FLOVU_OPERATOR_LOGIN=off (nur in der Sicherungs-Probe, ADR 0062 D3) legt die Rolle ohne Anmeldung und ohne
# Passwort an: Dort meldet sich niemand als fluvo_operator an, der Abzug braucht die Rolle nur, weil er ihr Rechte
# und Policies vergibt. Ohne den Schalter gilt LOGIN mit Pflicht-Passwort; jeder andere Wert bricht ab.
#
# Werte kommen ausschließlich aus Umgebungsvariablen; psql-Variablen quoten Namen (:"…") und Literale
# (:'…'), es werden keine SQL-Strings zusammengesetzt. Das Passwort geht nie als Argument an psql (-v): psql liest
# es im SQL-Block mit \getenv selbst aus seiner Umgebung (psql ab 15; das Image ist PostgreSQL 17).
#
# Bleibt nach dem Entzug eine Mitgliedschaft der Rolle übrig, endet das Skript mit Fehler.
set -euo pipefail

readonly OPERATOR_USER=fluvo_operator
: "${FLOVU_DB_NAME:?}"
if [[ -n "${FLOVU_OPERATOR_USER+set}" && "$FLOVU_OPERATOR_USER" != "$OPERATOR_USER" ]]; then
  echo "Abbruch: FLOVU_OPERATOR_USER muss $OPERATOR_USER sein; keine Rolle verändert." >&2
  exit 1
fi
case "${FLOVU_OPERATOR_LOGIN-on}" in
  on)
    : "${FLOVU_OPERATOR_PASSWORD:?}"
    # psql liest es im SQL-Block mit \getenv aus seiner Umgebung, nie von der Befehlszeile: Die sieht jeder
    # Prozess auf dem Rechner (ps, /proc/<pid>/cmdline).
    export FLOVU_OPERATOR_PASSWORD
    login=on
    ;;
  off)
    login=off
    # Ohne Anmeldung braucht psql kein Passwort; es soll dann auch nicht in seiner Umgebung stehen.
    unset FLOVU_OPERATOR_PASSWORD
    ;;
  *)
    echo 'Abbruch: FLOVU_OPERATOR_LOGIN ist nur off oder nicht gesetzt; keine Rolle verändert.' >&2
    exit 1
    ;;
esac

psql --no-psqlrc -v ON_ERROR_STOP=1 --username "${POSTGRES_USER:-postgres}" --dbname postgres \
  -v db_name="$FLOVU_DB_NAME" \
  -v operator_user="$OPERATOR_USER" \
  -v operator_login="$login" <<'SQL'
-- Scheitert die Passwort-Anweisung, schriebe der Server sie sonst samt Passwort ins Protokoll (nur als Superuser
-- für die eigene Sitzung einstellbar).
SET log_min_error_statement = panic;
SET log_statement = none;
SELECT NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'operator_user') AS create_role \gset
\if :create_role
CREATE ROLE :"operator_user";
\endif

\if :operator_login
\getenv operator_password FLOVU_OPERATOR_PASSWORD
ALTER ROLE :"operator_user" LOGIN PASSWORD :'operator_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT CONNECTION LIMIT 3;
\unset operator_password
\else
ALTER ROLE :"operator_user" NOLOGIN PASSWORD NULL
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT CONNECTION LIMIT 3;
\endif

-- Keine Mitgliedschaften in beide Richtungen: von Hand vergebene wieder entziehen. Ab PostgreSQL 16 gilt jede
-- Mitgliedschaft je Vergeber, und ein REVOKE ohne GRANTED BY entzieht nur die des Aufrufers; deshalb je Zeile mit
-- ihrem tatsaechlichen Vergeber. CASCADE nimmt Mitgliedschaften mit, die ein Mitglied mit ADMIN-Recht daraus
-- weitergegeben hat; ohne bricht der Entzug ab (dependent privileges exist), und genau die sollen ohnehin weg.
-- format(%I) quotet die Namen auf dem Server.
SELECT format('REVOKE %I FROM %I GRANTED BY %I CASCADE', r.rolname, u.rolname, g.rolname)
  FROM pg_auth_members m
  JOIN pg_roles r ON r.oid = m.roleid
  JOIN pg_roles u ON u.oid = m.member
  JOIN pg_roles g ON g.oid = m.grantor
 WHERE u.rolname = :'operator_user' \gexec
SELECT format('REVOKE %I FROM %I GRANTED BY %I CASCADE', r.rolname, u.rolname, g.rolname)
  FROM pg_auth_members m
  JOIN pg_roles r ON r.oid = m.roleid
  JOIN pg_roles u ON u.oid = m.member
  JOIN pg_roles g ON g.oid = m.grantor
 WHERE r.rolname = :'operator_user' \gexec

-- Danach darf keine Mitgliedschaft uebrig sein, in keiner Richtung. Bleibt eine (etwa mit einem Vergeber, den es
-- nicht mehr gibt), endet das Skript mit Fehler, statt eine Rolle mit fremden Rechten als eingerichtet zu melden.
SELECT EXISTS (
  SELECT 1
    FROM pg_auth_members m
    JOIN pg_roles o ON o.oid IN (m.roleid, m.member)
   WHERE o.rolname = :'operator_user'
) AS membership_left \gset
\if :membership_left
DO $$ BEGIN RAISE EXCEPTION 'fluvo_operator hat nach dem Entzug noch eine Mitgliedschaft; von Hand pruefen.'; END $$;
\endif

GRANT CONNECT ON DATABASE :"db_name" TO :"operator_user";

\connect :"db_name"
GRANT USAGE ON SCHEMA public TO :"operator_user";
SQL
