import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { violationsFor } from './helpers/depcruise.js';

// Ein anderes Paket wird nur über seinen Namen importiert (`@fluvo/db`, `@fluvo/db/operator`), nie über einen
// relativen Pfad in dessen Ordner. Sonst ginge der Import an den Eingängen (`exports`) des Pakets vorbei, und
// Regeln, die an diesen Eingängen ansetzen, sähen ihn nicht.

const RULE = 'no-relative-import-into-other-package';

const at = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));

describe('no-relative-import-into-other-package rule', () => {
  it('flags a relative import from packages/core into packages/db', async () => {
    expect(
      await violationsFor(at('../../core/__fixtures__/relative-cross-package')),
    ).toContainEqual({
      rule: RULE,
      from: 'packages/core/__fixtures__/relative-cross-package/src/index.ts',
    });
  });

  it('flags a relative import from apps/api into packages/db', async () => {
    expect(
      await violationsFor(at('../../../apps/api/__fixtures__/operator-deep-relative')),
    ).toContainEqual({
      rule: RULE,
      from: 'apps/api/__fixtures__/operator-deep-relative/src/shared/helper.ts',
    });
  });

  it('does not flag relative imports within the same package', async () => {
    const found = await violationsFor(at('../__fixtures__/operator-reexport'));
    expect(found.filter((v) => v.rule === RULE)).toEqual([]);
  });
});
