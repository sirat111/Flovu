import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { violationsFor } from './helpers/depcruise.js';

// Über die Treiber-Eingänge von drizzle (`drizzle-orm/node-postgres` und die übrigen) öffnet eine Datei eine eigene
// Verbindung, ohne `pg` selbst zu importieren. Auch das darf nur innerhalb `packages/db` geschehen (Regel 10, einziger
// DB-Zugang `withTenant`). Gegenprobe: je Treiber-Eingang eine Datei unter `apps/__fixtures__/`, dazu eine, die nur
// den Abfrage-Baukasten `drizzle-orm` benutzt und nicht gemeldet werden darf.

const FIXTURE = fileURLToPath(
  new URL('../../../apps/__fixtures__/drizzle-driver-direct', import.meta.url),
);
const DRIVER_FILES = [
  'neon-http.ts',
  'neon-serverless.ts',
  'neon.ts',
  'node-postgres-migrator.ts',
  'node-postgres.ts',
  'pg-proxy.ts',
  'pglite.ts',
  'postgres-js.ts',
  'vercel-postgres.ts',
];

async function flaggedFiles(): Promise<string[]> {
  return (await violationsFor(FIXTURE))
    .filter((v) => v.rule === 'no-direct-pg')
    .map((v) => v.from.split('/').at(-1) ?? '')
    .sort();
}

describe('no-direct-pg rule for the driver entries of drizzle', () => {
  it.each(DRIVER_FILES)(
    'flags %s, a file outside packages/db using a drizzle driver',
    async (file) => {
      expect(await flaggedFiles()).toContain(file);
    },
  );

  it('does not flag the query builder of drizzle on its own', async () => {
    expect(await flaggedFiles()).not.toContain('query-builder-only.ts');
  });
});
