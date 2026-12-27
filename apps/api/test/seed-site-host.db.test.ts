import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveTenantByHost } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  fakeSiteLabel,
  siteHostsOf,
  type DbClient,
} from '@fluvo/db/testing';
import { DEMO_SITE_HOST, runSeed, type SeedDeps } from '../seed/run-seed.js';

// Die Testdaten tragen auf Wunsch die Vorschau-Adresse des Beispiel-Auftritts ein (ADR 0078 Punkt 2), damit die
// Website lokal eine Karte zeigt. Eingetragen wird als Eigentuemerin, wie der Seed es sonst tut; die Laufzeitrolle
// darf in `site_hosts` nicht schreiben. Ohne Wunsch bleibt die Tabelle fuer das Restaurant leer: Die Seed-Tests laufen
// mehrfach in derselben Datenbank, und eine Adresse gehoert hoechstens einem Restaurant.

const TWO_SEEDS_TIMEOUT_MS = 20_000;
const deps: SeedDeps = {
  now: () => new Date('2026-10-13T10:00:00.000Z'),
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

describe('runSeed with a site host', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('names the preview address of the example presence', () => {
    expect(DEMO_SITE_HOST).toBe('beispiel-lumen.localhost');
  });

  it(
    'registers the given host for the seeded restaurant and only then',
    async () => {
      const host = `${fakeSiteLabel('beispiel-seed')}.localhost`;
      const withHost = await runSeed(migrator, deps, { siteHost: host });
      expect(await siteHostsOf(migrator, withHost.tenantId)).toEqual([host]);
      expect(await resolveTenantByHost(host)).toEqual({ tenant_id: withHost.tenantId });

      const without = await runSeed(migrator, deps);
      expect(await siteHostsOf(migrator, without.tenantId)).toEqual([]);
    },
    TWO_SEEDS_TIMEOUT_MS,
  );
});
