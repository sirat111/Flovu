import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// AP-062 S5 / ADR 0035 D2: Der Server liefert die gebaute App aus. Fehlt der Build (`dist/index.html`),
// soll der Start LAUT scheitern statt eine leere App auszuliefern. `assertBuiltApp(dir)` ist diese
// Startpruefung: vorhandenes `index.html` -> kein Wurf; fehlend -> Wurf.
//
// Rot heute, weil `apps/api/src/static-dir.ts` noch nicht existiert.
import { assertBuiltApp } from '../src/static-dir.js';

const builtFixture = fileURLToPath(new URL('./__fixtures__/web-dist', import.meta.url));
const missingDir = fileURLToPath(new URL('./__fixtures__/gibt-es-nicht', import.meta.url));

describe('assertBuiltApp', () => {
  it('wirft nicht, wenn das Fixture ein index.html enthaelt', () => {
    expect(() => assertBuiltApp(builtFixture)).not.toThrow();
  });

  it('wirft, wenn der Ordner fehlt (kein index.html)', () => {
    expect(() => assertBuiltApp(missingDir)).toThrow();
  });
});
