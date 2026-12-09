// Gegenprobe-Fixture: Hilfsmodul ohne Betreiber-Bezug, das `packages/db/src/with-tenant.ts` über einen relativen
// Pfad in ein anderes Paket importiert. Gemeldet wird `../operator/via-helper.ts`.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-import-rule.test.ts` cruist sie gezielt.
import { withTenant } from '../../../../../../packages/db/src/with-tenant.js';

export const tenantPath = withTenant;
