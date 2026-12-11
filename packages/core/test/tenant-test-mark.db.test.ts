import { tenantIsTest } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Die Testmarke des eigenen Restaurants (`tenants.is_test`) gegen echtes PostgreSQL als `fluvo_app`: Gelesen wird nur
// die Zeile des Tenants der Sitzung, auch wenn ein anderes Restaurant ein Test-Restaurant ist. Ist die Zeile nicht
// lesbar, ist es kein Test-Restaurant. Erfundene Restaurants.

describe('tenantIsTest', () => {
  let migrator: DbClient;
  let marked: string;
  let real: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    marked = (await seedTenant(migrator, { name: 'Pizzeria Testmarke A (erfunden)' })).id;
    real = (await seedTenant(migrator, { name: 'Pizzeria Testmarke B (erfunden)' })).id;
    await runAsTenant(migrator, marked, () =>
      migrator.query('update tenants set is_test = true where id = $1', [marked]),
    );
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('is true for a test restaurant', async () => {
    expect(await withTenant(marked, (tx) => tenantIsTest(tx))).toBe(true);
  });

  it('is false for a real restaurant while another one is a test restaurant', async () => {
    expect(await withTenant(real, (tx) => tenantIsTest(tx))).toBe(false);
  });

  it('is false when the row of the tenant cannot be read', async () => {
    expect(await withTenant(randomUUID(), (tx) => tenantIsTest(tx))).toBe(false);
  });

  it('reads each restaurant in turn on the same pool without carrying the mark over', async () => {
    const marks = [];
    for (const tenantId of [marked, real, marked, real]) {
      marks.push(await withTenant(tenantId, (tx) => tenantIsTest(tx)));
    }
    expect(marks).toEqual([true, false, true, false]);
  });
});
