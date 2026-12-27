import { randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveTenantByHost } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  fakeSiteLabel,
  siteHostsOf,
  type DbClient,
} from '@fluvo/db/testing';
import { DEMO_SITE_HOSTS, runSeed, type SeedDeps } from '../seed/run-seed.js';

// Die Testdaten tragen auf Wunsch die Vorschau-Adressen der Beispiel-Auftritte ein (ADR 0078 Punkt 2), damit die
// Website lokal eine Karte zeigt. Beide Auftritte gehoeren demselben Test-Restaurant: Viele Browser-Tests gehen von
// genau einem Restaurant in den Testdaten aus. Eingetragen wird als Eigentuemerin, wie der Seed es sonst tut; die
// Laufzeitrolle darf in `site_hosts` nicht schreiben. Ohne Wunsch bleibt die Tabelle fuer das Restaurant leer: Die
// Seed-Tests laufen mehrfach in derselben Datenbank, und eine Adresse gehoert hoechstens einem Restaurant.

const TWO_SEEDS_TIMEOUT_MS = 20_000;
const deps: SeedDeps = {
  now: () => new Date('2026-10-13T10:00:00.000Z'),
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

// Die Adressen, die die Beispiel-Auftritte selbst nennen. Als Text gelesen: Die API importiert nichts aus der Website,
// und ein relativer Import in ein anderes Paket ist ohnehin gesperrt.
const AUFTRITTE = fileURLToPath(new URL('../../site/auftritte/', import.meta.url));

function hostsOfExamplePresences(): string[] {
  const hosts: string[] = [];
  for (const entry of readdirSync(AUFTRITTE, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const source = readFileSync(`${AUFTRITTE}${entry.name}/auftritt.ts`, 'utf8');
    const list = /hosts:\s*\[([^\]]*)\]/.exec(source)?.[1];
    if (list === undefined) throw new Error(`Auftritt ${entry.name}: keine Adressen gefunden`);
    for (const [, host] of list.matchAll(/'([^']+)'/g)) if (host !== undefined) hosts.push(host);
  }
  return hosts.sort();
}

describe('runSeed with site hosts', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('names the preview addresses of both example presences', () => {
    expect(DEMO_SITE_HOSTS).toEqual(['beispiel-lumen.localhost', 'beispiel-funke.localhost']);
  });

  it('names exactly the addresses the example presences declare', () => {
    const declared = hostsOfExamplePresences();
    expect(declared.length).toBeGreaterThanOrEqual(2);
    expect([...DEMO_SITE_HOSTS].sort()).toEqual(declared);
  });

  // Die echten Demo-Adressen nur in diesem einen Fall: Die Test-Datenbank wird je Lauf neu aufgebaut, und eine Adresse
  // gehoert hoechstens einem Restaurant.
  it(
    'registers both demo addresses for the one seeded restaurant',
    async () => {
      const seeded = await runSeed(migrator, deps, { siteHosts: DEMO_SITE_HOSTS });
      expect(await siteHostsOf(migrator, seeded.tenantId)).toEqual([...DEMO_SITE_HOSTS].sort());
      for (const host of DEMO_SITE_HOSTS) {
        expect(await resolveTenantByHost(host)).toEqual({ tenant_id: seeded.tenantId });
      }
      const third = `${fakeSiteLabel('beispiel-dritte')}.localhost`;
      expect(await resolveTenantByHost(third)).toBeNull();
    },
    TWO_SEEDS_TIMEOUT_MS,
  );

  it(
    'registers the given hosts for the seeded restaurant and only then',
    async () => {
      const hosts = [
        `${fakeSiteLabel('beispiel-seed-a')}.localhost`,
        `${fakeSiteLabel('beispiel-seed-b')}.localhost`,
      ];
      const withHosts = await runSeed(migrator, deps, { siteHosts: hosts });
      expect(await siteHostsOf(migrator, withHosts.tenantId)).toEqual([...hosts].sort());

      const without = await runSeed(migrator, deps);
      expect(await siteHostsOf(migrator, without.tenantId)).toEqual([]);
    },
    TWO_SEEDS_TIMEOUT_MS,
  );

  // `pnpm seed` setzt die Datenbank vorher zurueck. Ohne Zuruecksetzen legt ein zweiter Lauf ein weiteres Restaurant an;
  // dessen Adressen duerfen weder doppelt entstehen noch still zum neuen Restaurant wandern.
  it(
    'leaves the hosts with the first restaurant when the seed runs again without a reset',
    async () => {
      const hosts = [
        `${fakeSiteLabel('beispiel-wieder-a')}.localhost`,
        `${fakeSiteLabel('beispiel-wieder-b')}.localhost`,
      ];
      const first = await runSeed(migrator, deps, { siteHosts: hosts });
      expect(await siteHostsOf(migrator, first.tenantId)).toEqual([...hosts].sort());

      await expect(runSeed(migrator, deps, { siteHosts: hosts })).rejects.toThrow();

      expect(await siteHostsOf(migrator, first.tenantId)).toEqual([...hosts].sort());
      for (const host of hosts) {
        expect(await resolveTenantByHost(host)).toEqual({ tenant_id: first.tenantId });
      }
    },
    TWO_SEEDS_TIMEOUT_MS,
  );
});
