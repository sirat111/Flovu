import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findStreetSuggestions } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  connectMigrator,
  closeQuietly,
  runAsTenant,
  seedTenant,
  seedDeliveryZone,
  buildStreetCsv,
  type DbClient,
  type SeededTenant,
} from '@fluvo/db/testing';
// Suche `findStreetSuggestions` laeuft INNERHALB `withTenant` (als fluvo_app) und
// joint die gemeinsame `streets` (ADR 0029, ohne tenant_id) gegen die PLZ der `delivery_zones` des Tenants
// (ADR 0053). Die RLS auf delivery_zones sorgt dafuer, dass nur PLZ des EIGENEN Liefergebiets
// herauskommen — ein Tenant sieht nie Strassen, die nur in den Zonen eines anderen liegen.
//
// Vertrag fuer die Bau-Phase:
//   @fluvo/core  findStreetSuggestions(
//                  tx: Tx, prefix: string, limit?: number,
//                ): Promise<readonly { street: string; city: string | null;
//                                      district: string | null; postal_code: string }[]>
//     — Praefix wird mit normalizeStreetName (@fluvo/schemas) abgebildet und per Praefix gematcht;
//       zu kurzer/leerer Praefix → leere Liste; Ergebnis durch `limit` begrenzt (Default der Umsetzung
//       ueberlassen). Die Liste SCHLAEGT NUR VOR (FA-17); die Zone entscheidet weiter resolveDeliveryZone.
//   Seeding der globalen `streets` ueber den echten Import `importStreets` (@fluvo/db/maintenance,
//   siehe streets-import.db.test.ts), damit der Test keine normalisierten Spaltennamen kennen muss.
//
// Oeffentliche, erfundene Strassennamen/Orte/PLZ — keine Personendaten, keine Hausnummern.
import { importStreets } from '@fluvo/db/maintenance';

// Beispiel-PLZ (oeffentlich): 10115/10117 Berlin-Mitte, 74405 Gaildorf (Teilorte), plus
// eine erfundene Test-PLZ 99901 fuer den Ortsteil-Zonen-Fall.
const STREETS = [
  { street: 'Hauptstraße', city: 'Berlin-Mitte (erfunden)', district: null, postalCode: '10115' },
  {
    street: 'Grenzstraße (erfunden)',
    city: 'Berlin-Mitte (erfunden)',
    district: null,
    postalCode: '10115',
  },
  {
    street: 'Grenzstraße (erfunden)',
    city: 'Berlin-Mitte (erfunden)',
    district: null,
    postalCode: '10117',
  },
  {
    street: 'Hauptstraße',
    city: 'Gaildorf (erfunden)',
    district: 'Gaildorf (erfunden)',
    postalCode: '74405',
  },
  {
    street: 'Hauptstraße',
    city: 'Unterrot (erfunden)',
    district: 'Unterrot (erfunden)',
    postalCode: '74405',
  },
  {
    street: 'Ruhestraße (erfunden)',
    city: 'Testdorf (erfunden)',
    district: null,
    postalCode: '99901',
  },
  // Fuellzeilen fuer den Limit-Test (alle in 10115, eindeutige Namen, Praefix „Zähl").
  ...Array.from({ length: 25 }, (_, i) => ({
    street: `Zählstraße ${String(i + 1).padStart(2, '0')} (erfunden)`,
    city: 'Berlin-Mitte (erfunden)',
    district: null,
    postalCode: '10115',
  })),
];

describe('findStreetSuggestions (within withTenant, join on the postal codes of delivery_zones)', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    // `streets` ist global (kein tenant_id) — einmal fuer alle Faelle importieren.
    await importStreets(migrator, buildStreetCsv(STREETS));
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Legt einen frischen Tenant mit je einer Zone fuer die angegebenen PLZ an und gibt die Tenant-ID zurueck.
  async function tenantWithPostalCodes(
    name: string,
    zones: ReadonlyArray<{ postalCode: string; name?: string }>,
  ): Promise<string> {
    const tenant: SeededTenant = await seedTenant(migrator, { name });
    for (const zone of zones) {
      await seedDeliveryZone(migrator, tenant.id, {
        name: zone.name ?? `Zone ${zone.postalCode} (erfunden)`,
        postalCode: zone.postalCode,
      });
    }
    return tenant.id;
  }

  it('two tenants one after the other: A sees only its own postal codes, never B', async () => {
    const a = await tenantWithPostalCodes('Pizzeria A (erfunden)', [{ postalCode: '10115' }]);
    const b = await tenantWithPostalCodes('Pizzeria B (erfunden)', [{ postalCode: '74405' }]);

    const forA = await withTenant(a, (tx) => findStreetSuggestions(tx, 'Haupt'));
    expect(forA.length).toBeGreaterThan(0);
    expect(forA.every((r) => r.postal_code === '10115')).toBe(true);
    expect(forA.some((r) => r.postal_code === '74405')).toBe(false);
    expect(forA.some((r) => r.street === 'Hauptstraße')).toBe(true);

    const forB = await withTenant(b, (tx) => findStreetSuggestions(tx, 'Haupt'));
    expect(forB.every((r) => r.postal_code === '74405')).toBe(true);
    expect(forB).toHaveLength(2); // Gaildorf + Unterrot
  });

  it('finds Hauptstraße for typed variants (str/straße, dot, case)', async () => {
    const t = await tenantWithPostalCodes('Variants (erfunden)', [{ postalCode: '10115' }]);
    for (const prefix of ['Haupt', 'hauptstr', 'Hauptstr.', 'HAUPTSTRA']) {
      const res = await withTenant(t, (tx) => findStreetSuggestions(tx, prefix));
      expect(
        res.some((r) => r.street === 'Hauptstraße' && r.postal_code === '10115'),
        `prefix ${prefix}`,
      ).toBe(true);
    }
  });

  it('same-named streets appear as separate hits with Ort/Ortsteil and PLZ', async () => {
    const t = await tenantWithPostalCodes('Gaildorf (erfunden)', [{ postalCode: '74405' }]);
    const res = await withTenant(t, (tx) => findStreetSuggestions(tx, 'Haupt'));
    expect(res).toHaveLength(2);
    expect(res.every((r) => r.street === 'Hauptstraße')).toBe(true);
    expect(new Set(res.map((r) => r.city))).toEqual(
      new Set(['Gaildorf (erfunden)', 'Unterrot (erfunden)']),
    );
  });

  it('a border street in two postal codes appears per PLZ when both are in the zones', async () => {
    const t = await tenantWithPostalCodes('Grenzfall (erfunden)', [
      { postalCode: '10115' },
      { postalCode: '10117' },
    ]);
    const res = await withTenant(t, (tx) => findStreetSuggestions(tx, 'Grenz'));
    expect(res).toHaveLength(2);
    expect(res.every((r) => r.street === 'Grenzstraße (erfunden)')).toBe(true);
    expect(new Set(res.map((r) => r.postal_code))).toEqual(new Set(['10115', '10117']));
  });

  it('zones sharing a postal code still suggest streets without a district (PLZ hit; resolveDeliveryZone decides)', async () => {
    // Konservativ (FA-17): die Suche filtert nur ueber die PLZ, nicht ueber den Namen der Zone —
    // sonst verschwaende sie Treffer. Die eigentliche Zonen-Autoritaet bleibt resolveDeliveryZone;
    // die Liste schlaegt nur vor. Darum erscheint eine Strasse OHNE Ortsteil-Angabe bei PLZ-Treffer.
    const t = await tenantWithPostalCodes('Ortsteil-Zone (erfunden)', [
      { postalCode: '99901', name: 'Testviertel-Nord (erfunden)' },
      { postalCode: '99901', name: 'Testviertel-Sued (erfunden)' },
    ]);
    const res = await withTenant(t, (tx) => findStreetSuggestions(tx, 'Ruhe'));
    expect(res.some((r) => r.street === 'Ruhestraße (erfunden)' && r.postal_code === '99901')).toBe(
      true,
    );
  });

  it('an empty or too-short prefix returns an empty list', async () => {
    const t = await tenantWithPostalCodes('Kurz (erfunden)', [{ postalCode: '10115' }]);
    expect(await withTenant(t, (tx) => findStreetSuggestions(tx, ''))).toHaveLength(0);
    expect(await withTenant(t, (tx) => findStreetSuggestions(tx, 'H'))).toHaveLength(0);
  });

  it('a restaurant without delivery zones gets an empty list', async () => {
    const t = await tenantWithPostalCodes('Ohne Zonen (erfunden)', []);
    expect(await withTenant(t, (tx) => findStreetSuggestions(tx, 'Haupt'))).toHaveLength(0);
  });

  it('ignores zones without a postal code and archived zones', async () => {
    const tenant = await seedTenant(migrator, { name: 'Ohne PLZ (erfunden)' });
    await seedDeliveryZone(migrator, tenant.id, { name: 'Altbestand (erfunden)' });
    const archived = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Entfernt (erfunden)',
      postalCode: '10115',
    });
    await runAsTenant(migrator, tenant.id, () =>
      migrator.query(`update delivery_zones set archived_at = now() where id = $1`, [archived]),
    );
    expect(await withTenant(tenant.id, (tx) => findStreetSuggestions(tx, 'Haupt'))).toHaveLength(0);
  });

  it('caps the result at the given limit', async () => {
    const t = await tenantWithPostalCodes('Limit (erfunden)', [{ postalCode: '10115' }]);
    const five = await withTenant(t, (tx) => findStreetSuggestions(tx, 'Zähl', 5));
    expect(five).toHaveLength(5);
    // Beleg, dass wirklich mehr da waren und das Limit (nicht Datenmangel) begrenzt hat.
    const many = await withTenant(t, (tx) => findStreetSuggestions(tx, 'Zähl', 100));
    expect(many).toHaveLength(25);
  });
});
