// Gegenprobe-Fixture: der Betreiber-Zugang selbst greift zum Laufzeit-Pool (`getDb`, angemeldet als
// `fluvo_app`) statt zum Kern-Modul ohne App-Pool. Die Regel `operator-code-reaches-only-allowed-db` muss diese
// Datei melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-import-rule.test.ts` cruist sie gezielt.
import { getDb } from '../../../../src/pool.js';

export const probe = getDb;
