// Gegenprobe-Fixture: Ein Betreiber-Befehl auf dem Server importiert die Konto-Schreibfunktionen. Das ist ihr einziger
// erlaubter Ort; die Regel `operator-account-admin-only-from-commands` darf diese Datei nicht melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-account-admin-rule.test.ts` cruist sie gezielt.
import { unlockOperatorAccount } from '@fluvo/core/operator-account-admin';

export const command = unlockOperatorAccount;
