import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readDeliveryZones } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { importStreets } from '@fluvo/db/maintenance';
import {
  buildStreetCsv,
  closeQuietly,
  connectMigrator,
  seedDeliveryZone,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';

// Leseweg der Zonen-Pflege mit dem Merkmal `has_streets` je Zone (ADR 0029): true, wenn die gemeinsame
// Strassenliste fuer die PLZ der Zone mindestens eine Strasse kennt — dieselbe PLZ-Bedingung wie die Suche
// (`postal_code_norm` gegen die PLZ der Zone ohne Leerzeichen). Eine Zone ohne PLZ hat keine Strassen (false); ihr
// fehlender Wert steht ohnehin als Pflege-Hinweis `postal_code_missing` da. Strassen selbst stehen nie in der
// Antwort. Laeuft als `fluvo_app` in `withTenant`.
//
// Die Strassenliste ist fuer alle Tests gemeinsam: eigene PLZ 9866x, die kein anderer Test einspielt. Erfundene
// Strassen, Orte und Restaurants.

const STREET = 'Teststraße Abdeckung (erfunden)';

describe('readDeliveryZones: has_streets per zone', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    await importStreets(
      migrator,
      buildStreetCsv([
        { street: STREET, city: 'Testort Abdeckung (erfunden)', postalCode: '98661' },
      ]),
    );
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('is true where the street list knows the postal code and false elsewhere', async () => {
    const tenant = await seedTenant(migrator, { name: 'Abdeckung (erfunden)' });
    const covered = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Mit Strassen (erfunden)',
      postalCode: '98661',
    });
    const spaced = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Mit Leerzeichen (erfunden)',
      postalCode: '98 661',
    });
    const uncovered = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Ohne Strassen (erfunden)',
      postalCode: '98662',
    });
    const withoutPostal = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Ohne PLZ (erfunden)',
    });

    const read = await withTenant(tenant.id, (tx) => readDeliveryZones(tx));
    const flag = (id: string) => read.zones.find((z) => z.id === id)?.has_streets;
    expect(flag(covered)).toBe(true);
    expect(flag(spaced)).toBe(true);
    expect(flag(uncovered)).toBe(false);
    expect(flag(withoutPostal)).toBe(false);
  });

  it('two tenants: B never sees the zone of A, and has_streets of B depends on its own zones only', async () => {
    const a = await seedTenant(migrator, { name: 'Abdeckung A (erfunden)' });
    const b = await seedTenant(migrator, { name: 'Abdeckung B (erfunden)' });
    const zoneA = await seedDeliveryZone(migrator, a.id, {
      name: 'A mit Strassen (erfunden)',
      postalCode: '98661',
    });
    const zoneB = await seedDeliveryZone(migrator, b.id, {
      name: 'B ohne Strassen (erfunden)',
      postalCode: '98662',
    });

    const readA = await withTenant(a.id, (tx) => readDeliveryZones(tx));
    const readB = await withTenant(b.id, (tx) => readDeliveryZones(tx));
    expect(readA.zones.map((z) => [z.id, z.has_streets])).toEqual([[zoneA, true]]);
    expect(readB.zones.map((z) => [z.id, z.has_streets])).toEqual([[zoneB, false]]);
  });

  it('never carries a street in the answer', async () => {
    const tenant = await seedTenant(migrator, { name: 'Ohne Strassennamen (erfunden)' });
    await seedDeliveryZone(migrator, tenant.id, { name: 'Zone (erfunden)', postalCode: '98661' });

    const read = await withTenant(tenant.id, (tx) => readDeliveryZones(tx));
    const text = JSON.stringify(read);
    expect(text).not.toContain('Teststraße');
    expect(text).not.toContain('Testort Abdeckung');
  });
});
