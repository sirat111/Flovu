// Gegenprobe-Fixture: ein Betreiber-Skript (zählt in .dependency-cruiser.cjs nur für die Regel-Tests als solches)
// erreicht über ein Hilfsmodul den Wartungs-Eingang `@fluvo/db/maintenance` (Migrator-Rolle). Die Regel
// `operator-code-reaches-only-allowed-db` muss diese Datei melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-import-rule.test.ts` cruist sie gezielt.
import { migrator } from './maintenance-helper.js';

export const probe = migrator;
