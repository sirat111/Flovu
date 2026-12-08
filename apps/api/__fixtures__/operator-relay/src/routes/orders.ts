// Gegenprobe-Fixture: Eine Restaurant-Route importiert den Betreiber-Zugang nicht selbst, sondern über einen
// Betreiber-Ort, der ihn weiterreicht (`../operator/relay.ts`). Die Regel
// `operator-db-unreachable-outside-operator-code` muss diese Datei als Anfang der Kette melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-import-rule.test.ts` cruist sie gezielt.
import { relayed } from '../operator/relay.js';

export const probe = relayed;
