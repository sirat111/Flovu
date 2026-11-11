-- Besitz und Rechte wie bei der Ersteinrichtung (docker/postgres/init/20-fluvo-roles.sh).
REVOKE ALL ON DATABASE :"target" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"target" TO :"app_user";
\connect :"target"
ALTER SCHEMA public OWNER TO :"migrator_user";
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO :"app_user";
