import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { violationNamesFor } from './helpers/depcruise.js';

// Nachbesserung S5 (AP-034, Pruefrunde 1): Der Wartungs-Eingang `@fluvo/db/maintenance` schreibt als
// Migrator ohne `withTenant` — er gehoert in Werkzeuge und die Vorfuehrung, nie in Laufzeitcode
// (apps/*/src, packages/core/src, packages/modules). Gegenprobe: die Fixture
// `packages/core/__fixtures__/maintenance-in-src` importiert ihn aus einem `src/`-Ordner des Kerns.

const maintenanceInSrcFixture = fileURLToPath(
  new URL('../../core/__fixtures__/maintenance-in-src', import.meta.url),
);

describe('no-maintenance-in-runtime rule', () => {
  it('flags a core src/ file that imports @fluvo/db/maintenance', async () => {
    const names = await violationNamesFor(maintenanceInSrcFixture);
    expect(names).toContain('no-maintenance-in-runtime');
  });
});
