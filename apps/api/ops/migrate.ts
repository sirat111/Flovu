import {
  migrateDatabase,
  migrationConnectionConfig,
  safeFailureSummary,
} from '@fluvo/db/maintenance';
import { flush, write } from './ops-process.js';
import { runMigrate } from './run-migrate.js';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Umbau-Läufer für den Server (ADR 0064): wendet die offenen Migrationen als Migrator-Rolle an, auf dem
// Server im Betreiber-Container (`docker compose run --rm ops …`). Der Ablauf steht in `run-migrate.ts`;
// hier werden nur die echten Ports eingesetzt.

let code: number;
try {
  code = await runMigrate(
    process.argv.slice(2),
    process.env,
    { migrate: (env) => migrateDatabase(migrationConnectionConfig(env)) },
    { out: write(process.stdout), err: write(process.stderr) },
  );
} catch (error) {
  process.stderr.write(`Abbruch: ${safeFailureSummary(error)}\n`);
  code = 1;
}
await flush(process.stdout);
await flush(process.stderr);
process.exit(code);
