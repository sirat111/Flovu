// Gegenprobe-Fixture: Betreiber-Code erreicht den Restaurant-Weg über ein Hilfsmodul, das `with-tenant` mit tiefem
// relativem Pfad statt über den Paketnamen holt. Die Regel `operator-code-reaches-only-allowed-db` muss diese Datei
// als Anfang der Kette melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-import-rule.test.ts` cruist sie gezielt.
import { tenantPath } from '../shared/helper.js';

export const probe = tenantPath;
