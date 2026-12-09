// Gegenprobe-Fixture: Betreiber-Code greift zum Restaurant-Weg `@fluvo/db` (withTenant, Laufzeit-Pool)
// statt zum eigenen Zugang `@fluvo/db/operator`. Die Regel `operator-code-only-via-operator-db` muss genau
// diesen Import melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-import-rule.test.ts` cruist sie gezielt.
import { withTenant } from '@fluvo/db';

export const probe = withTenant;
