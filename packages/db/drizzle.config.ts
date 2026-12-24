import { defineConfig } from 'drizzle-kit';
import { schemaFiles } from './drizzle.generate.config.js';
import { migrationConnectionConfig } from './src/maintenance/connection.js';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Konfiguration für drizzle-kit, wo es mit der Datenbank spricht (`pnpm db:migrate`). Es arbeitet als
// Eigentümer-Rolle (Migrationen/DDL), nie als Laufzeitrolle.
// Die Werte kommen aus der Umgebung (über das Skript mit --env-file) und
// werden beim Laden einmal geprüft — mit derselben Prüfung wie beim Umbau-Läufer, samt TLS-Einstellung
// (Q32). Eine Meldung nennt nur Variablennamen.
const connection = migrationConnectionConfig(process.env);

export default defineConfig({
  ...schemaFiles,
  dbCredentials: {
    host: connection.host,
    port: connection.port,
    database: connection.database,
    user: connection.user,
    password: connection.password,
    ssl: connection.ssl,
  },
});
