// Gegenprobe-Fixture: Betreiber-Code importiert `@fluvo/core`, das auf dem Restaurant-Weg `@fluvo/db` aufbaut.
// Die Regel `operator-code-reaches-only-allowed-db` muss diese Datei melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-import-rule.test.ts` cruist sie gezielt.
import { businessDateFor } from '@fluvo/core';

export const probe = businessDateFor;
