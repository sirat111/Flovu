// Gegenprobe-Fixture: Laufzeitcode des Kerns (ein `src/`-Ordner) importiert den Wartungs-Eingang
// `@fluvo/db/maintenance`. Die Regel `no-maintenance-in-runtime` muss genau diesen Import melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/no-maintenance-in-runtime.test.ts` cruist sie gezielt.
import { importStreets } from '@fluvo/db/maintenance';

export const probe = importStreets;
