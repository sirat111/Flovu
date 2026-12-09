// Gegenprobe-Fixture: Betreiber-Code erreicht den Restaurant-Weg `@fluvo/db` über ein eigenes Zwischenmodul
// (`../shared/tenant-path.ts`). Die Regel `operator-code-reaches-only-allowed-db` muss diese Datei melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-import-rule.test.ts` cruist sie gezielt.
import { tenantPath } from '../shared/tenant-path.js';

export const probe = tenantPath;
