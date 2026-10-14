import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { violationNamesFor } from './helpers/depcruise.js';

// Test-Seeds und Test-Verbindungen (`@fluvo/db/testing`) duerfen nie in Produktionscode geraten.
// Gegenprobe: die Fixture `packages/core/__fixtures__/testing-in-src` liegt in einem `src/`-Ordner,
// importiert `@fluvo/db/testing` und muss `no-testing-helpers-in-src` verletzen.

const testingInSrcFixture = fileURLToPath(
  new URL('../../core/__fixtures__/testing-in-src', import.meta.url),
);

describe('no-testing-helpers-in-src rule', () => {
  it('flags a src/ file that imports @fluvo/db/testing', async () => {
    const names = await violationNamesFor(testingInSrcFixture);
    expect(names).toContain('no-testing-helpers-in-src');
  });
});
