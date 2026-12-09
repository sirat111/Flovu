// Gegenprobe-Fixture: Hilfsmodul ohne Betreiber-Bezug, das die Test-Helfer importiert. Gemeldet wird
// `./operator-via-testing.ts`.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-import-rule.test.ts` cruist sie gezielt.
import * as helpers from '@fluvo/db/testing';

export const testing = helpers;
