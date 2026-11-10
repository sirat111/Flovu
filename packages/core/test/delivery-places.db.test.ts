import {
  listDeliveryPlaces,
  resolveDeliveryZone,
  suggestDeliveryStreets,
  type ZoneCandidate,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { importStreets } from '@fluvo/db/maintenance';
import {
  buildStreetCsv,
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedDeliveryZone,
  seedOpeningHours,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { DeliveryPlacesResponseSchema } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveDeliveryTerms } from '../src/delivery-terms.js';

// Orte des Liefergebiets und Straßenvorschläge für die Annahme (ADR 0053): je aktive Lieferzone ein Ort, mit ID, Namen
// und PLZ der Zone, aus den eigenen Zonen (RLS). Ein Ort ist nur Hilfe für die Oberfläche: die Zone bestimmt weiter
// die Zuordnung über PLZ und Ortsteil — die Eigenschaftstests prüfen, dass jeder Ort genau dahin führt und dass kein
// angebotener Ort bei der Lieferprüfung abgelehnt wird. Straßen der gemeinsamen Liste (ohne tenant_id, ADR 0029)
// bekommen ihren Ort nur, wenn ihre Zone eindeutig ist. Eigene PLZ 9877x, damit die gemeinsame Straßenliste anderer
// Tests nichts verfälscht. Erfundene Testdaten.

const NORTH = 'Testort-Nord (erfunden)';
const SOUTH = 'Testort-Süd (erfunden)';
const VILLAGE = 'Testdorf (erfunden)';
const CORNER = 'Süd-Ecke (erfunden)';
const DOUBLE = 'Doppel-Süd (erfunden)';
const BROKEN = 'Kaputt\u0007teil (erfunden)';

const STREETS = [
  {
    street: 'Lindenweg (erfunden)',
    city: 'Testort (erfunden)',
    district: NORTH,
    postalCode: '98771',
  },
  {
    street: 'Lindenweg (erfunden)',
    city: 'Testort (erfunden)',
    district: null,
    postalCode: '98771',
  },
  { street: 'Lindenweg (erfunden)', city: VILLAGE, district: null, postalCode: '98772' },
  { street: 'Ahornweg (erfunden)', city: VILLAGE, district: null, postalCode: '98772' },
  {
    street: 'Lindenweg (erfunden)',
    city: 'Testort (erfunden)',
    district: CORNER,
    postalCode: '98774',
  },
  {
    street: 'Lindenweg (erfunden)',
    city: 'Testort (erfunden)',
    district: DOUBLE,
    postalCode: '98777',
  },
  // Nur B liefert in diese PLZ.
  {
    street: 'Lindenweg (erfunden)',
    city: 'Fremdort (erfunden)',
    district: null,
    postalCode: '98779',
  },
];

describe('listDeliveryPlaces and suggestDeliveryStreets', () => {
  let migrator: DbClient;
  let tenantA: string;
  let tenantB: string;
  let empty: string;
  const zoneOf: Record<string, string> = {};
  const zoneOfB: Record<string, string> = {};

  async function candidates(tenantId: string): Promise<ZoneCandidate[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<ZoneCandidate>(
        `select id as zone_id, name, postal_code from delivery_zones where archived_at is null`,
      );
      return res.rows;
    });
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    await importStreets(migrator, buildStreetCsv(STREETS));

    tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Orte A (erfunden)' })).id;
    for (let weekday = 0; weekday <= 6; weekday += 1) {
      await seedOpeningHours(migrator, tenantA, { weekday, openTime: '00:00', closeTime: '23:59' });
    }
    const zones: [string, string, string | null, { deliveryFeeCents?: null }?][] = [
      // Zwei Zonen auf derselben PLZ, der Name unterscheidet sie.
      ['north', NORTH, '98771'],
      ['south', SOUTH, '98771'],
      // Allein auf ihrer PLZ: gilt für die ganze PLZ.
      ['village', VILLAGE, '98772'],
      // Zwei Zonen derselben PLZ, deren Namen nur in der Unicode-Form verschieden sind (Fehlpflege, Q47).
      ['cornerOne', CORNER, '98774'],
      ['cornerTwo', CORNER.normalize('NFD'), '98774'],
      // Derselbe Name (nur in der Unicode-Form verschieden) auf zwei PLZ: der erste wird angeboten.
      ['doubleFirst', DOUBLE.normalize('NFD'), '98775'],
      ['doubleSecond', DOUBLE, '98777'],
      // Zone ohne Gebühr: nicht wählbar.
      ['noFee', 'Zone ohne Gebühr (erfunden)', '98776', { deliveryFeeCents: null }],
      // Altbestand ohne PLZ: nicht wählbar.
      ['legacy', 'Altbestand (erfunden)', null],
      // Fehlpflege, die die Datenbank zulässt: ein Steuerzeichen im Namen.
      ['broken', BROKEN, '98778'],
    ];
    for (const [key, name, postalCode, extra] of zones) {
      zoneOf[key] = await seedDeliveryZone(migrator, tenantA, { name, postalCode, ...extra });
    }

    tenantB = (await seedTenant(migrator, { name: 'Test-Pizzeria Orte B (erfunden)' })).id;
    zoneOfB.shared = await seedDeliveryZone(migrator, tenantB, {
      name: 'Fremdteil (erfunden)',
      postalCode: '98771',
    });
    zoneOfB.own = await seedDeliveryZone(migrator, tenantB, {
      name: 'Fremdort (erfunden)',
      postalCode: '98779',
    });
    // Gleicher Name wie bei A auf anderer PLZ: kollidiert bei A nicht.
    zoneOfB.south = await seedDeliveryZone(migrator, tenantB, { name: SOUTH, postalCode: '98760' });

    empty = (await seedTenant(migrator, { name: 'Test-Pizzeria Ohne Zonen (erfunden)' })).id;
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('lists one place per zone under its name and leaves the rest out with a reason', async () => {
    const result = await withTenant(tenantA, (tx) => listDeliveryPlaces(tx));
    expect(DeliveryPlacesResponseSchema.safeParse(result).success).toBe(true);
    const place = (key: string, name: string, postal: string) => ({
      place_id: zoneOf[key],
      zone_id: zoneOf[key],
      postal_code: postal,
      district: name,
      display_name: name,
    });
    expect(result.places).toEqual(
      expect.arrayContaining([
        place('north', NORTH, '98771'),
        // Bs gleichnamige Zone auf anderer PLZ kollidiert bei A nicht.
        place('south', SOUTH, '98771'),
        place('village', VILLAGE, '98772'),
        place('doubleFirst', DOUBLE.normalize('NFD'), '98775'),
      ]),
    );
    expect(result.places).toHaveLength(4);
    expect(result.incomplete).toEqual(
      expect.arrayContaining([
        { place_id: zoneOf.cornerOne, problem: 'ambiguous_area' },
        { place_id: zoneOf.cornerTwo, problem: 'ambiguous_area' },
        { place_id: zoneOf.doubleSecond, problem: 'name_collision' },
        { place_id: zoneOf.noFee, zone_id: zoneOf.noFee, problem: 'zone_incomplete' },
        { place_id: zoneOf.legacy, zone_id: zoneOf.legacy, problem: 'postal_code_missing' },
        { place_id: zoneOf.broken, problem: 'invalid_area' },
      ]),
    );
    expect(result.incomplete).toHaveLength(6);
  });

  it('hands the field paths of an invalid zone to the caller, never the value', async () => {
    const found: unknown[] = [];
    await withTenant(tenantA, (tx) =>
      listDeliveryPlaces(tx, { onInvalid: (entry, issues) => found.push({ entry, issues }) }),
    );
    expect(found).toEqual([
      {
        entry: { place_id: zoneOf.broken, problem: 'invalid_area' },
        issues: [
          { path: 'district', code: 'invalid_format' },
          { path: 'display_name', code: 'invalid_format' },
        ],
      },
    ]);
    expect(JSON.stringify(found)).not.toContain('Kaputt');
  });

  // Eigener Tenant: Die Datenbank lässt die Fehlpflege zu (ein Tabulator in der PLZ), das Anlegen lehnt sie ab.
  it('leaves a zone out whose postal code holds other whitespace than blanks, never its value', async () => {
    const tenant = (await seedTenant(migrator, { name: 'Test-Pizzeria PLZ Tab (erfunden)' })).id;
    const tabbed = await seedDeliveryZone(migrator, tenant, {
      name: 'Zone PLZ Tab (erfunden)',
      postalCode: '987\t60',
    });
    await seedDeliveryZone(migrator, tenant, {
      name: 'Zone PLZ gut (erfunden)',
      postalCode: '98761',
    });
    const found: unknown[] = [];

    const result = await withTenant(tenant, (tx) =>
      listDeliveryPlaces(tx, { onInvalid: (entry, issues) => found.push({ entry, issues }) }),
    );

    expect(DeliveryPlacesResponseSchema.safeParse(result).success).toBe(true);
    expect(result.places.map((p) => p.postal_code)).toEqual(['98761']);
    expect(result.incomplete).toEqual([{ place_id: tabbed, problem: 'invalid_area' }]);
    expect(found).toEqual([
      {
        entry: { place_id: tabbed, problem: 'invalid_area' },
        issues: [
          { path: 'postal_code', code: 'invalid_format' },
          { path: 'postal_code', code: 'custom' },
        ],
      },
    ]);
  });

  it('leaves an archived zone out entirely', async () => {
    const tenant = (await seedTenant(migrator, { name: 'Test-Pizzeria Archiv (erfunden)' })).id;
    const gone = await seedDeliveryZone(migrator, tenant, {
      name: 'Entfernt (erfunden)',
      postalCode: '98761',
    });
    await runAsTenant(migrator, tenant, () =>
      migrator.query(`update delivery_zones set archived_at = now() where id = $1`, [gone]),
    );
    expect(await withTenant(tenant, (tx) => listDeliveryPlaces(tx))).toEqual({
      places: [],
      incomplete: [],
    });
  });

  it('never lists the zones of another tenant, and the other tenant sees and resolves its own', async () => {
    const text = JSON.stringify(await withTenant(tenantA, (tx) => listDeliveryPlaces(tx)));
    expect(text).not.toContain('Fremdteil');
    expect(text).not.toContain('98779');
    for (const zoneId of Object.values(zoneOfB)) expect(text).not.toContain(zoneId);

    const ofB = await withTenant(tenantB, (tx) => listDeliveryPlaces(tx));
    expect(ofB.places.map((p) => p.place_id).sort()).toEqual(Object.values(zoneOfB).sort());
    for (const zoneId of Object.values(zoneOf)) expect(JSON.stringify(ofB)).not.toContain(zoneId);
    const streetsOfB = await withTenant(tenantB, (tx) => suggestDeliveryStreets(tx, 'linden'));
    // B hat auf 98771 nur eine Zone: Sie gilt für die ganze PLZ, auch für Straßen mit As Ortsteil.
    expect(streetsOfB.map((s) => s.postal_code).sort()).toEqual(['98771', '98771', '98779']);
    expect(streetsOfB.find((s) => s.postal_code === '98779')?.place_id).toBe(zoneOfB.own);
    expect(streetsOfB.filter((s) => s.postal_code === '98771').map((s) => s.place_id)).toEqual([
      zoneOfB.shared,
      zoneOfB.shared,
    ]);
  });

  it('gives an empty list to a restaurant without zones', async () => {
    expect(await withTenant(empty, (tx) => listDeliveryPlaces(tx))).toEqual({
      places: [],
      incomplete: [],
    });
  });

  it('leads every selectable place to its own zone, which then accepts the delivery', async () => {
    const result = await withTenant(tenantA, (tx) => listDeliveryPlaces(tx));
    const zones = await candidates(tenantA);
    expect(result.places.length).toBeGreaterThan(0);
    for (const place of result.places) {
      const address = {
        postal_code: place.postal_code,
        ...(place.district === null ? {} : { city_district: place.district }),
      };
      expect(resolveDeliveryZone(address, zones), place.display_name).toEqual({
        kind: 'zone',
        zone_id: place.zone_id,
      });
      // Die Lieferprüfung der Vorschau und des Anlegens lehnt keinen angebotenen Ort ab.
      const terms = await withTenant(tenantA, (tx) => resolveDeliveryTerms(tx, address));
      expect(terms, place.display_name).toMatchObject({
        ok: true,
        terms: { zone_id: place.zone_id },
      });
    }
  });

  it('suggests streets of the own postal codes with their zone only when it is unique and offered', async () => {
    const suggestions = await withTenant(tenantA, (tx) => suggestDeliveryStreets(tx, 'linden'));
    const byPostal = (postal: string, district: string | null) =>
      suggestions.find((s) => s.postal_code === postal && s.district === district);
    // Geteilte PLZ: nur der Ortsteil, der wie eine Zone heißt, führt zu ihr.
    expect(byPostal('98771', NORTH)?.place_id).toBe(zoneOf.north);
    expect(byPostal('98771', null)).toBeDefined();
    expect(byPostal('98771', null)?.place_id).toBeNull();
    // Allein auf der PLZ: die ganze PLZ.
    expect(byPostal('98772', null)?.place_id).toBe(zoneOf.village);
    // Mehrdeutige Zone: kein Ort.
    expect(byPostal('98774', CORNER)).toBeDefined();
    expect(byPostal('98774', CORNER)?.place_id).toBeNull();
    // Die Zone der Straße wird nicht angeboten (Namenskollision): kein Ort.
    expect(byPostal('98777', DOUBLE)).toBeDefined();
    expect(byPostal('98777', DOUBLE)?.place_id).toBeNull();
    // Eine PLZ nur von B: nie vorgeschlagen.
    expect(suggestions.some((s) => s.postal_code === '98779')).toBe(false);

    const zones = await candidates(tenantA);
    const offered = new Set(
      (await withTenant(tenantA, (tx) => listDeliveryPlaces(tx))).places.map((p) => p.place_id),
    );
    for (const s of suggestions) {
      if (s.place_id === null) continue;
      expect(offered.has(s.place_id)).toBe(true);
      expect(
        resolveDeliveryZone(
          {
            postal_code: s.postal_code,
            ...(s.district === null ? {} : { city_district: s.district }),
          },
          zones,
        ),
      ).toEqual({ kind: 'zone', zone_id: s.place_id });
    }
  });

  it('suggests nothing below two characters', async () => {
    expect(await withTenant(tenantA, (tx) => suggestDeliveryStreets(tx, 'l'))).toEqual([]);
    expect(await withTenant(tenantA, (tx) => suggestDeliveryStreets(tx, ''))).toEqual([]);
  });

  it('leaves out an invalid street suggestion on its own and reports its field paths', async () => {
    // Fehlpflege in der gemeinsamen Liste, die der Import nie zulassen würde: ein Steuerzeichen.
    await migrator.query(
      `insert into streets (street, city, district, postal_code, street_norm, city_norm,
                            district_norm, postal_code_norm)
       values ($1, null, null, '98772', $2, '', '', '98772')
       on conflict do nothing`,
      ['Lindenhof\u0007 (erfunden)', 'lindenhof\u0007 (erfunden)'],
    );
    const found: unknown[] = [];
    const suggestions = await withTenant(tenantA, (tx) =>
      suggestDeliveryStreets(tx, 'lindenh', { onInvalid: (issues) => found.push(issues) }),
    );
    expect(suggestions).toEqual([]);
    expect(found).toEqual([[{ path: 'street', code: 'invalid_format' }]]);
  });

  it('names a place after its zone, whatever towns the street list knows for its postal code', async () => {
    // Fehlpflege in der gemeinsamen Liste, die der Import nie zulassen würde: ein Bidi-Steuerzeichen im Ort.
    await migrator.query(
      `insert into streets (street, city, district, postal_code, street_norm, city_norm,
                            district_norm, postal_code_norm)
       values ($1, $2, null, '98766', $3, $4, '', '98766')
       on conflict do nothing`,
      [
        'Eschenweg (erfunden)',
        'Bruch\u202Eort (erfunden)',
        'eschenweg (erfunden)',
        'bruch\u202Eort (erfunden)',
      ],
    );
    const t = (await seedTenant(migrator, { name: 'Test-Pizzeria Ortsname (erfunden)' })).id;
    const zone = await seedDeliveryZone(migrator, t, {
      name: 'Eschenviertel (erfunden)',
      postalCode: '98766',
    });
    const found: unknown[] = [];
    const result = await withTenant(t, (tx) =>
      listDeliveryPlaces(tx, { onInvalid: (entry, issues) => found.push({ entry, issues }) }),
    );
    expect(result).toEqual({
      places: [
        {
          place_id: zone,
          zone_id: zone,
          postal_code: '98766',
          district: 'Eschenviertel (erfunden)',
          display_name: 'Eschenviertel (erfunden)',
        },
      ],
      incomplete: [],
    });
    expect(found).toEqual([]);
  });
});
