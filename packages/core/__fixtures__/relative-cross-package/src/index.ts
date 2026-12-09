// Gegenprobe-Fixture: Code von packages/core importiert eine Datei von packages/db über einen relativen Pfad statt
// über den Paketnamen `@fluvo/db`. So ginge er an den Eingängen (`exports`) des Pakets vorbei. Die Regel
// `no-relative-import-into-other-package` muss genau diesen Import melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/relative-package-import-rule.test.ts` cruist sie gezielt.
import { withTenant } from '../../../../db/src/with-tenant.js';

export const probe = withTenant;
