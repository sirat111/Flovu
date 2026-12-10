// Gegenprobe-Fixture: Ein Test-Helfer außerhalb der Tests des Betreiber-Codes importiert die Betreiber-Anmeldung des
// Kerns unmittelbar. Die Regel `operator-code-imported-only-by-operator-places` muss ihn melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-mount-rule.test.ts` cruist sie gezielt.
import { createOperatorSessions } from '@fluvo/core/operator-auth';

export const probe = createOperatorSessions;
