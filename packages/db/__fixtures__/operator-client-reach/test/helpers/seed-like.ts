// Gegenprobe-Fixture: ein Helfer, der die Test-Verbindung als `fluvo_operator` weiterreicht.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-import-rule.test.ts` cruist sie gezielt.
import { connectOperator } from './operator-client.js';

export const probe = connectOperator;
