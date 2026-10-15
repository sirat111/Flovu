import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { violationNamesFor } from './helpers/depcruise.js';

// Der pg-Treiber darf nur innerhalb `packages/db` auftauchen (Regel 10, einziger DB-Zugang
// `withTenant`). Gegenprobe: Fixtures unter `apps/__fixtures__/` importieren `pg` und die verwandten
// Treiber-Pakete direkt ausserhalb `packages/db` und muessen `no-direct-pg` verletzen.

const directPgFixture = fileURLToPath(
  new URL('../../../apps/__fixtures__/pg-direct', import.meta.url),
);
const RELATED_DRIVERS: ReadonlyArray<readonly [string, string]> = [
  ['pg-pool', '../../../apps/__fixtures__/pg-pool-direct'],
  ['pg-native', '../../../apps/__fixtures__/pg-native-direct'],
  ['pg-cursor', '../../../apps/__fixtures__/pg-cursor-direct'],
  ['postgres', '../../../apps/__fixtures__/postgres-direct'],
];
const relatedDriverFixtures: ReadonlyArray<readonly [string, string]> = RELATED_DRIVERS.map(
  ([name, rel]) => [name, fileURLToPath(new URL(rel, import.meta.url))],
);

describe('no-direct-pg rule', () => {
  it('flags a file outside packages/db that imports pg directly', async () => {
    const names = await violationNamesFor(directPgFixture);
    expect(names).toContain('no-direct-pg');
  });

  it.each(relatedDriverFixtures)(
    'flags a file outside packages/db that imports %s directly',
    async (_name, fixture) => {
      const names = await violationNamesFor(fixture);
      expect(names).toContain('no-direct-pg');
    },
  );
});
