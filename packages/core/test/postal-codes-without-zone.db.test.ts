import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postalCodesWithoutZone } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedDeliveryZone,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';

// Welche PLZ einer eingespielten Strassenliste haben beim Restaurant keine Lieferzone? Fuer diese PLZ schlaegt die
// Annahme keine Strassen vor (`findStreetSuggestions` filtert ueber dieselbe Bedingung). Laeuft als `fluvo_app`
// innerhalb `withTenant`: Zonen eines anderen Restaurants zaehlen nie (RLS auf delivery_zones, ADR 0029, ADR 0053).
//
// Vertrag:
//   @fluvo/core  postalCodesWithoutZone(tx: Tx, postalCodes: readonly string[]): Promise<readonly string[]>
//     — die PLZ aus `postalCodes` ohne aktive Zone des Tenants mit dieser PLZ; archivierte Zonen und Zonen ohne PLZ
//       zaehlen nicht; Leerzeichen zaehlen auf beiden Seiten nicht (wie die Suche); Ergebnis in Normalform (ohne
//       Leerzeichen), ohne Doppel, aufsteigend.
// Erfundene Restaurants, oeffentliche Beispiel-PLZ.

describe('postalCodesWithoutZone (within withTenant)', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function tenantWithZones(
    name: string,
    postalCodes: ReadonlyArray<string | null>,
  ): Promise<string> {
    const tenant = await seedTenant(migrator, { name });
    let n = 0;
    for (const postalCode of postalCodes) {
      n += 1;
      await seedDeliveryZone(migrator, tenant.id, {
        name: `Zone ${n} (erfunden)`,
        postalCode,
      });
    }
    return tenant.id;
  }

  it('two tenants: each sees only its own zones', async () => {
    const a = await tenantWithZones('PLZ-Pruefung A (erfunden)', ['10115']);
    const b = await tenantWithZones('PLZ-Pruefung B (erfunden)', ['10117']);

    expect(await withTenant(a, (tx) => postalCodesWithoutZone(tx, ['10115', '10117']))).toEqual([
      '10117',
    ]);
    expect(await withTenant(b, (tx) => postalCodesWithoutZone(tx, ['10115', '10117']))).toEqual([
      '10115',
    ]);
  });

  it('a restaurant without zones misses every given postal code, once each and sorted', async () => {
    const t = await tenantWithZones('Ohne Zonen (erfunden)', []);
    expect(
      await withTenant(t, (tx) => postalCodesWithoutZone(tx, ['10117', '10115', '10117'])),
    ).toEqual(['10115', '10117']);
  });

  it('archived zones and zones without a postal code do not count', async () => {
    const tenant = await seedTenant(migrator, { name: 'Archiv und Altbestand (erfunden)' });
    await seedDeliveryZone(migrator, tenant.id, { name: 'Altbestand (erfunden)' });
    const archived = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Entfernt (erfunden)',
      postalCode: '10115',
    });
    await runAsTenant(migrator, tenant.id, () =>
      migrator.query(`update delivery_zones set archived_at = now() where id = $1`, [archived]),
    );

    expect(await withTenant(tenant.id, (tx) => postalCodesWithoutZone(tx, ['10115']))).toEqual([
      '10115',
    ]);
  });

  it('ignores spaces in the postal code on both sides, like the street search', async () => {
    const t = await tenantWithZones('Leerzeichen (erfunden)', ['10 115', '10117']);
    expect(
      await withTenant(t, (tx) => postalCodesWithoutZone(tx, ['10115', '10 117', '10 119'])),
    ).toEqual(['10119']);
  });

  it('an empty list stays empty', async () => {
    const t = await tenantWithZones('Leere Liste (erfunden)', ['10115']);
    expect(await withTenant(t, (tx) => postalCodesWithoutZone(tx, []))).toEqual([]);
  });
});
