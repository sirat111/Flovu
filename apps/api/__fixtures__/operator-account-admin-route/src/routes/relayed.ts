// Gegenprobe-Fixture: Eine Datei des Web-Teils erreicht die Konto-Schreibfunktionen nicht selbst, sondern über eine
// Betreiber-Route, die sie weiterreicht (`../operator/sign-in-route.ts`). Die Regel
// `operator-account-admin-only-from-commands` muss auch diese Datei als Anfang einer Kette melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-account-admin-rule.test.ts` cruist sie gezielt.
import { probe } from '../operator/sign-in-route.js';

export const relayed = probe;
