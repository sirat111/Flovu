import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { violationNamesFor } from './helpers/depcruise.js';

// Schichtung core → db (ADR 0020): `core` darf `@fluvo/schemas` und `@fluvo/db` importieren; `db`
// importiert NIE aufwaerts (`core`, `modules`, `apps`). Gegenprobe: die Fixture
// `packages/db/__fixtures__/core-import` importiert `@fluvo/core` (die verbotene Richtung db → core)
// und muss `db-allowed-deps` verletzen.

const dbToCoreFixture = fileURLToPath(new URL('../__fixtures__/core-import', import.meta.url));

describe('core → db layering rule (ADR 0020)', () => {
  it('flags a file inside packages/db that imports @fluvo/core (db-allowed-deps)', async () => {
    const names = await violationNamesFor(dbToCoreFixture);
    expect(names).toContain('db-allowed-deps');
  });
});
