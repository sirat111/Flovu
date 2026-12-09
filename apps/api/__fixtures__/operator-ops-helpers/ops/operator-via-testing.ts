// Gegenprobe-Fixture: ein Betreiber-Skript erreicht über ein Hilfsmodul die Test-Helfer `@fluvo/db/testing`
// (packages/db/test/helpers). Die Regel `operator-code-reaches-only-allowed-db` muss diese Datei melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-import-rule.test.ts` cruist sie gezielt.
import { testing } from './testing-helper.js';

export const probe = testing;
