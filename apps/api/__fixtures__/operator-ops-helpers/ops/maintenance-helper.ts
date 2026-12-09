// Gegenprobe-Fixture: Hilfsmodul ohne Betreiber-Bezug, das den Wartungs-Eingang importiert. Gemeldet wird
// `./operator-via-maintenance.ts`.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-import-rule.test.ts` cruist sie gezielt.
import { migrateDatabase } from '@fluvo/db/maintenance';

export const migrator = migrateDatabase;
