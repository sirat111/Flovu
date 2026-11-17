import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Der Image-Bau holt pnpm über corepack in der Fassung aus `packageManager`. Mit Prüfsumme lädt corepack
// genau diese Datei oder bricht ab, statt still eine andere zu nehmen.
const manifest = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8'),
);

describe('packageManager in package.json', () => {
  it('pins pnpm by version and sha512 checksum', () => {
    expect(manifest.packageManager).toMatch(
      /^pnpm@[0-9]+\.[0-9]+\.[0-9]+\+sha512\.[0-9a-f]{128}$/,
    );
  });
});
