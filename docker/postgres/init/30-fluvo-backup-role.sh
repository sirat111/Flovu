#!/usr/bin/env bash
# Nur lesende Sicherungsrolle (ADR 0062 D3). Läuft beim ersten Start mit leerem Datenverzeichnis nach
# 20-fluvo-roles.sh; für eine bestehende Instanz startet der Betreiber es einmal von Hand im
# Datenbank-Container (dort als Superuser `postgres`):
#   docker compose exec -T -e FLUVO_BACKUP_PASSWORD db bash -s < docker/postgres/init/30-fluvo-backup-role.sh
# Wiederholbar: legt die Rolle an, falls sie fehlt, und setzt sonst alle Eigenschaften genau so.
#
# Die Rolle `fluvo_backup`:
#   - liest alles (Mitglied nur von `pg_read_all_data`) und umgeht die Zeilen-Sicherheit (BYPASSRLS),
#     denn jede fluvo-Tabelle trägt FORCE ROW LEVEL SECURITY und pg_dump liest jede Tabelle ganz;
#   - schreibt nichts: kein Superuser, keine Datenbanken oder Rollen anlegen, keine Replikation,
#     Eigentümer von nichts, Transaktionen standardmäßig nur lesend, wenige Verbindungen.
# Ob sie sich nur aus dem Sicherungs-Netz anmelden darf, regelt pg_hba auf dem Server.
#
# Werte kommen ausschließlich aus Umgebungsvariablen; psql-Variablen quoten Namen (:"…") und Literale
# (:'…'), es werden keine SQL-Strings zusammengesetzt.
set -euo pipefail

: "${FLUVO_DB_NAME:?}" "${FLUVO_BACKUP_PASSWORD:?}"
FLUVO_BACKUP_USER="${FLUVO_BACKUP_USER:-fluvo_backup}"

psql --no-psqlrc -v ON_ERROR_STOP=1 --username "${POSTGRES_USER:-postgres}" --dbname postgres \
  -v db_name="$FLUVO_DB_NAME" \
  -v backup_user="$FLUVO_BACKUP_USER" \
  -v backup_password="$FLUVO_BACKUP_PASSWORD" <<'SQL'
SELECT NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'backup_user') AS create_role \gset
\if :create_role
CREATE ROLE :"backup_user";
\endif

ALTER ROLE :"backup_user" LOGIN PASSWORD :'backup_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS INHERIT CONNECTION LIMIT 3;
-- Zweiter Gürtel neben den fehlenden Schreibrechten: jede Transaktion beginnt nur lesend.
ALTER ROLE :"backup_user" SET default_transaction_read_only = on;

-- Mitglied nur von pg_read_all_data: frühere Mitgliedschaften (von Hand vergeben) wieder entziehen.
-- format(%I) quotet die Namen auf dem Server.
SELECT format('REVOKE %I FROM %I', r.rolname, :'backup_user')
  FROM pg_auth_members m
  JOIN pg_roles r ON r.oid = m.roleid
  JOIN pg_roles u ON u.oid = m.member
 WHERE u.rolname = :'backup_user' AND r.rolname <> 'pg_read_all_data' \gexec
GRANT pg_read_all_data TO :"backup_user";

GRANT CONNECT ON DATABASE :"db_name" TO :"backup_user";
SQL
