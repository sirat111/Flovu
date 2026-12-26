import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Das Umbau-Image `ops` trägt nur Laufzeit-Pakete, die Migrationen und die Betreiber-Skripte. Der Umbau läuft
// über den Umbau-Läufer (ADR 0064 Abschnitt 2) mit dem Migrator aus drizzle-orm, nicht über drizzle-kit.
// Die Dateiliste prüft findForbiddenPaths am gebauten Image; hier stehen die Bauteile davor.
const read = (path) =>
  readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

/** Die Kette der Bau-Stufen von `stage` bis zu einem Image außerhalb der Datei. */
function stageChain(dockerfile, stage) {
  const parents = new Map(
    [...dockerfile.matchAll(/^FROM\s+(\S+)\s+AS\s+(\S+)\s*$/gim)].map((m) => [m[2], m[1]]),
  );
  const chain = [];
  for (let current = stage; parents.has(current); current = parents.get(current)) {
    chain.push(current);
    if (chain.length > parents.size) throw new Error('Bau-Stufen im Kreis');
  }
  return chain;
}

describe('the ops target', () => {
  it('builds its files on the production install, not on the full install with dev tools', () => {
    const dockerfile = read('Dockerfile');
    const chain = stageChain(dockerfile, 'ops-files');
    expect(chain[0]).toBe('ops-files');
    expect(chain).toContain('prod-deps');
    expect(chain).not.toContain('deps');
  });

  it('is checked by running the migration runner, without drizzle-kit', () => {
    const cli = read('tools/image-check/cli.mjs');
    expect(cli).not.toMatch(/drizzle-kit\/bin\.cjs/);
    expect(cli).toMatch(/apps\/api\/ops\/migrate\.ts/);
    expect(cli).toMatch(/apps\/api\/demo\/enable-ts\.mjs/);
  });

  it('requires every migration of the journal in the image', () => {
    expect(read('tools/image-check/cli.mjs')).toMatch(/findMissingMigrations\(/);
  });
});
