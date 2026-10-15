// Gegenprobe-Fixture: Produktionscode (ein `src/`-Ordner) importiert die Test-Helfer
// `@fluvo/db/testing`. Die Regel `no-testing-helpers-in-src` muss genau diesen Import melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/no-testing-helpers-in-src.test.ts` cruist sie gezielt.
import { seedTenant } from '@fluvo/db/testing';

export const probe = seedTenant;
