// Gegenprobe-Fixture: der Betreiber-Zugang selbst (zählt in .dependency-cruiser.cjs nur für die Regel-Tests als
// solcher) importiert den Restaurant-Weg `with-tenant` direkt. Die Regel `operator-code-reaches-only-allowed-db`
// muss diese Datei melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-import-rule.test.ts` cruist sie gezielt.
import { withTenant } from '../../../../src/with-tenant.js';

export const probe = withTenant;
