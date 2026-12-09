// Gegenprobe-Fixture: Kern-Code außerhalb der Betreiber-Anmeldung importiert den Betreiber-Zugang
// `@fluvo/db/operator`. Die Regel `operator-db-unreachable-outside-operator-code` muss ihn melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-import-rule.test.ts` cruist sie gezielt.
import { withOperator } from '@fluvo/db/operator';

export const probe = withOperator;
