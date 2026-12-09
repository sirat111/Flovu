// Gegenprobe-Fixture: Eine Betreiber-Route im Web-Teil importiert die Konto-Schreibfunktionen der Befehle. Die Regel
// `operator-account-admin-only-from-commands` muss diese Datei melden: Konten anlegen, entsperren, abschalten und
// Passwort oder Code neu setzen gibt es nur per Befehl auf dem Server (ADR 0070 Punkt 6).
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-account-admin-rule.test.ts` cruist sie gezielt.
import { unlockOperatorAccount } from '@fluvo/core/operator-account-admin';

export const probe = unlockOperatorAccount;
