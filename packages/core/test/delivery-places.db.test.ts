import {
  listDeliveryPlaces,
  resolveDeliveryZone,
  suggestDeliveryStreets,
  type ZoneArea,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { importStreets } from '@fluvo/db/maintenance';
import {
  buildStreetCsv,
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedOpeningHours,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { DeliveryPlacesResponseSchema } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveDeliveryTerms } from '../src/delivery-terms.js';

// Orte des Liefergebiets und Straßenvorschläge für die Annahme. Die Orte kommen aus den eigenen
// Gebieten (RLS), die Ortsnamen für reine PLZ-Gebiete aus der gemeinsamen Straßenliste (ohne
// tenant_id, ADR 0029). Ein Ort ist nur Hilfe für die Oberfläche: die Zone bestimmt weiter die
// Zuordnung über PLZ und Ortsteil — die Eigenschaftstests prüfen, dass jeder Ort genau dahin führt
// und dass kein angebotener Ort bei der Lieferprüfung abgelehnt wird.
// Eigene PLZ 9877x, damit die gemeinsame Straßenliste anderer Tests nichts verfälscht.

const NORTH = 'Testort-Nord (erfunden)';
const SOUTH = 'Testort-Süd (erfunden)';
const CORNER = 'Süd-Ecke (erfunden)';
const DOUBLE = 'Doppel-Süd (erfunden)';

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
  {
    street: 'Lindenweg (erfunden)',
    city: 'Testdorf (erfunden)',
    district: null,
    postalCode: '98772',
  },
  {
    street: 'Ahornweg (erfunden)',
    city: 'Testdorf (erfunden)',
    district: null,
    postalCode: '98772',
  },
  {
    street: 'Birkenweg (erfunden)',
    city: 'Erstort (erfunden)',
    district: null,
    postalCode: '98773',
  },
  {
    street: 'Birkenweg (erfunden)',
    city: 'Zweitort (erfunden)',
    district: null,
    postalCode: '98773',
  },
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
  const placeOf: Record<string, string> = {};
  let zoneOne: string;
  let zoneTwo: string;
  let zoneNoFee: string;
  let zoneB: string;
  let placeOfB: Record<string, string>;

  async function placeIds(tenantId: string): Promise<Record<string, string>> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{
        id: string;
        postal_code: string;
        district: string | null;
      }>(`select id, postal_code, district from delivery_zone_areas`);
      return Object.fromEntries(
        res.rows.map((r) => [`${r.postal_code}|${r.district ?? ''}`, r.id]),
      );
    });
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    await importStreets(migrator, buildStreetCsv(STREETS));

    tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Orte A (erfunden)' })).id;
    zoneOne = await seedDeliveryZone(migrator, tenantA, { name: 'Zone Eins (erfunden)' });
    zoneTwo = await seedDeliveryZone(migrator, tenantA, { name: 'Zone Zwei (erfunden)' });
    zoneNoFee = await seedDeliveryZone(migrator, tenantA, {
      name: 'Zone ohne Gebühr (erfunden)',
      deliveryFeeCents: null,
    });
    for (let weekday = 0; weekday <= 6; weekday += 1) {
      await seedOpeningHours(migrator, tenantA, { weekday, openTime: '00:00', closeTime: '23:59' });
    }
    const areas: [string, string, string | null][] = [
      [zoneOne, '98771', NORTH],
      [zoneOne, '98771', SOUTH],
      [zoneTwo, '98772', null],
      [zoneTwo, '98773', null],
      // Derselbe Ortsteil in zwei Zonen, nur in der Unicode-Form verschieden (Fehlpflege, Q47).
      [zoneOne, '98774', CORNER],
      [zoneTwo, '98774', CORNER.normalize('NFD')],
      // Derselbe Ortsteil in einer zweiten PLZ: der Name bekommt die PLZ dazu.
      [zoneTwo, '98775', NORTH],
      // Zone ohne Gebühr: nicht wählbar.
      [zoneNoFee, '98776', null],
      // Derselbe Ortsteil zweimal in derselben Zone: einer wird angeboten, der andere gemeldet.
      [zoneOne, '98777', DOUBLE],
      [zoneOne, '98777', DOUBLE.normalize('NFD')],
      // Fehlpflege, die die Datenbank zulässt: ein Steuerzeichen im Ortsteil.
      [zoneTwo, '98778', 'Kaputt\u0007teil (erfunden)'],
      // Ortsteil nur aus Leerzeichen: wie die ganze PLZ.
      [zoneTwo, '98770', '   '],
    ];
    for (const [zone, postalCode, district] of areas) {
      await seedDeliveryZoneArea(migrator, tenantA, zone, { postalCode, district });
    }
    const ids = await placeIds(tenantA);
    const key = (postal: string, district: string | null) =>
      ids[`${postal}|${district ?? ''}`] ?? '';
    Object.assign(placeOf, {
      north: key('98771', NORTH),
      south: key('98771', SOUTH),
      town: key('98772', null),
      towns: key('98773', null),
      cornerOne: key('98774', CORNER),
      cornerTwo: key('98774', CORNER.normalize('NFD')),
      northAgain: key('98775', NORTH),
      noFee: key('98776', null),
      doubleFirst: key('98777', DOUBLE),
      doubleSecond: key('98777', DOUBLE.normalize('NFD')),
      broken: key('98778', 'Kaputt\u0007teil (erfunden)'),
      blank: key('98770', '   '),
    });

    tenantB = (await seedTenant(migrator, { name: 'Test-Pizzeria Orte B (erfunden)' })).id;
    zoneB = await seedDeliveryZone(migrator, tenantB, { name: 'Zone Fremd (erfunden)' });
    await seedDeliveryZoneArea(migrator, tenantB, zoneB, {
      postalCode: '98771',
      district: 'Fremdteil (erfunden)',
    });
    await seedDeliveryZoneArea(migrator, tenantB, zoneB, { postalCode: '98779' });
    // Gleicher Ortsteil wie bei A in anderer PLZ — darf bei A keinen PLZ-Zusatz auslösen.
    await seedDeliveryZoneArea(migrator, tenantB, zoneB, { postalCode: '98760', district: SOUTH });
    placeOfB = await placeIds(tenantB);

    empty = (await seedTenant(migrator, { name: 'Test-Pizzeria Ohne Zonen (erfunden)' })).id;
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('lists the own places with unique derived names and leaves the rest out with a reason', async () => {
    const result = await withTenant(tenantA, (tx) => listDeliveryPlaces(tx));
    expect(DeliveryPlacesResponseSchema.safeParse(result).success).toBe(true);
    const named = Object.fromEntries(
      result.places
        .filter((p) => p.place_id !== placeOf.doubleFirst && p.place_id !== placeOf.doubleSecond)
        .map((p) => [p.place_id, p.display_name]),
    );
    expect(named).toEqual({
      [placeOf.north ?? '']: `${NORTH} (98771)`,
      // Bs gleichnamiger Ortsteil in anderer PLZ löst bei A keinen Zusatz aus.
      [placeOf.south ?? '']: SOUTH,
      [placeOf.town ?? '']: 'Testdorf (erfunden)',
      [placeOf.towns ?? '']: 'PLZ 98773',
      [placeOf.northAgain ?? '']: `${NORTH} (98775)`,
      [placeOf.blank ?? '']: 'PLZ 98770',
    });
    // Doppelt gepflegt in derselben Zone: genau einer wird angeboten, der andere gemeldet.
    const doubles = [placeOf.doubleFirst, placeOf.doubleSecond];
    const offeredDouble = result.places.filter((p) => doubles.includes(p.place_id));
    expect(offeredDouble).toHaveLength(1);
    const reportedDouble = doubles.find((x) => x !== offeredDouble[0]?.place_id);
    const blank = result.places.find((p) => p.place_id === placeOf.blank);
    expect(blank?.district).toBeNull();
    expect(result.incomplete).toEqual(
      expect.arrayContaining([
        { place_id: placeOf.cornerOne, problem: 'ambiguous_area' },
        { place_id: placeOf.cornerTwo, problem: 'ambiguous_area' },
        { place_id: placeOf.noFee, zone_id: zoneNoFee, problem: 'zone_incomplete' },
        { place_id: reportedDouble, problem: 'duplicate_area' },
        { place_id: placeOf.broken, problem: 'invalid_area' },
      ]),
    );
    expect(result.incomplete).toHaveLength(5);
  });

  it('hands the field paths of an invalid area to the caller, never the value', async () => {
    const found: unknown[] = [];
    await withTenant(tenantA, (tx) =>
      listDeliveryPlaces(tx, { onInvalid: (entry, issues) => found.push({ entry, issues }) }),
    );
    expect(found).toEqual([
      {
        entry: { place_id: placeOf.broken, problem: 'invalid_area' },
        issues: [{ path: 'district', code: 'invalid_format' }],
      },
    ]);
  });

  // Eigener Tenant: Die Datenbank lässt die Fehlpflege zu, das Anlegen lehnte die PLZ aber ab.
  it('leaves an area out whose postal code is nothing but blanks, never its value', async () => {
    const tenant = (await seedTenant(migrator, { name: 'Test-Pizzeria PLZ leer (erfunden)' })).id;
    const zone = await seedDeliveryZone(migrator, tenant, { name: 'Zone PLZ leer (erfunden)' });
    await seedDeliveryZoneArea(migrator, tenant, zone, { postalCode: '   ' });
    await seedDeliveryZoneArea(migrator, tenant, zone, { postalCode: '98760' });
    const ids = await placeIds(tenant);
    const found: unknown[] = [];

    const result = await withTenant(tenant, (tx) =>
      listDeliveryPlaces(tx, { onInvalid: (entry, issues) => found.push({ entry, issues }) }),
    );

    expect(DeliveryPlacesResponseSchema.safeParse(result).success).toBe(true);
    expect(result.places.map((place) => place.postal_code)).toEqual(['98760']);
    expect(result.incomplete).toEqual([{ place_id: ids['   |'], problem: 'invalid_area' }]);
    expect(found).toEqual([
      {
        entry: { place_id: ids['   |'], problem: 'invalid_area' },
        issues: [{ path: 'postal_code', code: 'custom' }],
      },
    ]);
  });

  it('never lists the areas of another tenant, and the other tenant sees its own', async () => {
    const text = JSON.stringify(await withTenant(tenantA, (tx) => listDeliveryPlaces(tx)));
    expect(text).not.toContain('Fremdteil');
    expect(text).not.toContain('98779');
    expect(text).not.toContain(zoneB);

    const ofB = await withTenant(tenantB, (tx) => listDeliveryPlaces(tx));
    expect(ofB.places.map((p) => p.place_id).sort()).toEqual(Object.values(placeOfB).sort());
    expect(JSON.stringify(ofB)).not.toContain(zoneOne);
    const streetsOfB = await withTenant(tenantB, (tx) => suggestDeliveryStreets(tx, 'linden'));
    // B liefert auch nach 98771 (mit eigenem Ortsteil): Straßen dort ohne passenden Ort.
    expect(streetsOfB.map((s) => s.postal_code).sort()).toEqual(['98771', '98771', '98779']);
    expect(streetsOfB.find((s) => s.postal_code === '98779')?.place_id).toBe(placeOfB['98779|']);
    expect(streetsOfB.filter((s) => s.postal_code === '98771').map((s) => s.place_id)).toEqual([
      null,
      null,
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
    const areas = await runAsTenant(migrator, tenantA, async () => {
      const res = await migrator.query<ZoneArea>(
        `select zone_id, postal_code, district from delivery_zone_areas`,
      );
      return res.rows;
    });
    expect(result.places.length).toBeGreaterThan(0);
    for (const place of result.places) {
      const address = {
        postal_code: place.postal_code,
        ...(place.district === null ? {} : { city_district: place.district }),
      };
      expect(resolveDeliveryZone(address, areas), place.display_name).toEqual({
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

  it('suggests streets of the own postal codes with their place only when it is unique', async () => {
    const suggestions = await withTenant(tenantA, (tx) => suggestDeliveryStreets(tx, 'linden'));
    const byPostal = (postal: string, district: string | null) =>
      suggestions.find((s) => s.postal_code === postal && s.district === district);
    expect(byPostal('98771', NORTH)).toBeDefined();
    expect(byPostal('98771', NORTH)?.place_id).toBe(placeOf.north);
    // Ohne Ortsteil in einer PLZ, die nur Ortsteil-Gebiete hat: kein eindeutiger Ort.
    expect(byPostal('98771', null)).toBeDefined();
    expect(byPostal('98771', null)?.place_id).toBeNull();
    expect(byPostal('98772', null)?.place_id).toBe(placeOf.town);
    // Mehrdeutiges Gebiet: kein Ort.
    expect(byPostal('98774', CORNER)).toBeDefined();
    expect(byPostal('98774', CORNER)?.place_id).toBeNull();
    // Doppelt gepflegt in derselben Zone: der angebotene der beiden.
    const offered = (await withTenant(tenantA, (tx) => listDeliveryPlaces(tx))).places.find(
      (p) => p.place_id === placeOf.doubleFirst || p.place_id === placeOf.doubleSecond,
    );
    expect(byPostal('98777', DOUBLE)).toBeDefined();
    expect(byPostal('98777', DOUBLE)?.place_id).toBe(offered?.place_id);
    // Eine PLZ nur von B: nie vorgeschlagen.
    expect(suggestions.some((s) => s.postal_code === '98779')).toBe(false);

    const areas = await runAsTenant(migrator, tenantA, async () => {
      const res = await migrator.query<ZoneArea & { id: string }>(
        `select id, zone_id, postal_code, district from delivery_zone_areas`,
      );
      return res.rows;
    });
    for (const s of suggestions) {
      if (s.place_id === null) continue;
      const zone = areas.find((a) => a.id === s.place_id)?.zone_id;
      expect(
        resolveDeliveryZone(
          {
            postal_code: s.postal_code,
            ...(s.district === null ? {} : { city_district: s.district }),
          },
          areas,
        ),
      ).toEqual({ kind: 'zone', zone_id: zone });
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

  // Fehlpflege in der gemeinsamen Liste, die der Import nie zulassen würde.
  async function insertRawStreet(street: string, city: string, postalCode: string): Promise<void> {
    await migrator.query(
      `insert into streets (street, city, district, postal_code, street_norm, city_norm,
                            district_norm, postal_code_norm)
       values ($1, $2, null, $3, $4, $5, '', $3)
       on conflict do nothing`,
      [street, city, postalCode, street.toLowerCase(), city.toLowerCase()],
    );
  }

  async function placesWithNotes(tenantId: string) {
    const found: unknown[] = [];
    const result = await withTenant(tenantId, (tx) =>
      listDeliveryPlaces(tx, {
        onInvalid: (entry, issues) => found.push({ entry, issues }),
      }),
    );
    expect(DeliveryPlacesResponseSchema.safeParse(result).success).toBe(true);
    return { result, found };
  }

  it('names a place by its postal code when a town of the street list breaks its form, and reports it', async () => {
    // Ein Bidi-Steuerzeichen im einzigen Ort der PLZ.
    await insertRawStreet('Eschenweg (erfunden)', 'Bruch\u202Eort (erfunden)', '98766');
    // Ein kaputter Ort neben einem gültigen: der gültige darf nicht als „der eine Ort" gelten.
    await insertRawStreet('Eschenweg (erfunden)', 'Bruch\u202Eort (erfunden)', '98763');
    await insertRawStreet('Ulmenweg (erfunden)', 'Heilort (erfunden)', '98763');
    const t = (await seedTenant(migrator, { name: 'Test-Pizzeria Ortsname (erfunden)' })).id;
    const zone = await seedDeliveryZone(migrator, t, {
      name: 'Zone Ortsname (erfunden)',
    });
    await seedDeliveryZoneArea(migrator, t, zone, { postalCode: '98766' });
    await seedDeliveryZoneArea(migrator, t, zone, { postalCode: '98763' });
    await seedDeliveryZoneArea(migrator, t, zone, {
      postalCode: '98771',
      district: NORTH,
    });
    const ids = await placeIds(t);

    const { result, found } = await placesWithNotes(t);
    expect(result.places.map((p) => [p.place_id, p.display_name]).sort()).toEqual(
      [
        [ids['98766|'], 'PLZ 98766'],
        [ids['98763|'], 'PLZ 98763'],
        [ids[`98771|${NORTH}`], NORTH],
      ].sort(),
    );
    expect(result.incomplete).toEqual([]);
    expect(found).toEqual(
      expect.arrayContaining(
        ['98766|', '98763|'].map((key) => ({
          entry: { place_id: ids[key], problem: 'invalid_town' },
          issues: [{ path: 'city', code: 'invalid_format' }],
        })),
      ),
    );
    expect(found).toHaveLength(2);
    expect(JSON.stringify(found)).not.toContain('Bruch');
  });

  it('names a place by its postal code when a town of the street list is too long', async () => {
    const longTown = `Langort (erfunden) ${'x'.repeat(201 - 'Langort (erfunden) '.length)}`;
    expect(longTown).toHaveLength(201);
    await insertRawStreet('Eschenweg (erfunden)', longTown, '98762');
    const t = (await seedTenant(migrator, { name: 'Test-Pizzeria Langort (erfunden)' })).id;
    const zone = await seedDeliveryZone(migrator, t, {
      name: 'Zone Langort (erfunden)',
    });
    await seedDeliveryZoneArea(migrator, t, zone, { postalCode: '98762' });
    const ids = await placeIds(t);

    const { result, found } = await placesWithNotes(t);
    expect(result.places.map((p) => [p.place_id, p.display_name])).toEqual([
      [ids['98762|'], 'PLZ 98762'],
    ]);
    expect(result.incomplete).toEqual([]);
    expect(found).toEqual([
      {
        entry: { place_id: ids['98762|'], problem: 'invalid_town' },
        issues: [{ path: 'city', code: 'too_big' }],
      },
    ]);
  });

  it('leaves out a name that still collides after adding the postal code, without failing', async () => {
    const t = (await seedTenant(migrator, { name: 'Test-Pizzeria Namen (erfunden)' })).id;
    const zone = await seedDeliveryZone(migrator, t, { name: 'Zone Namen (erfunden)' });
    // Ein Ortsteil heißt selbst so, wie ein anderer mit PLZ-Zusatz heißen würde.
    await seedDeliveryZoneArea(migrator, t, zone, {
      postalCode: '98767',
      district: 'Kreuz (erfunden)',
    });
    await seedDeliveryZoneArea(migrator, t, zone, {
      postalCode: '98768',
      district: 'Kreuz (erfunden)',
    });
    await seedDeliveryZoneArea(migrator, t, zone, {
      postalCode: '98769',
      district: 'Kreuz (erfunden) (98767)',
    });
    const result = await withTenant(t, (tx) => listDeliveryPlaces(tx));
    expect(DeliveryPlacesResponseSchema.safeParse(result).success).toBe(true);
    expect(result.places).toHaveLength(2);
    expect(result.incomplete).toEqual([
      { place_id: expect.any(String), problem: 'name_collision' },
    ]);
  });

  it('may suggest a street with a place that the place list leaves out', async () => {
    // Vertrag: die Straßensuche leitet keine Namen ab. Ein Ort, den die Liste wegen seines Namens
    // auslässt, kann trotzdem an einem Vorschlag stehen; die Oberfläche behandelt ihn wie `null`.
    const t = (await seedTenant(migrator, { name: 'Test-Pizzeria Vertrag (erfunden)' })).id;
    const zone = await seedDeliveryZone(migrator, t, { name: 'Zone Vertrag (erfunden)' });
    const colliding = 'Kreuz (erfunden) (98767)';
    for (const [postalCode, district] of [
      ['98767', 'Kreuz (erfunden)'],
      ['98768', 'Kreuz (erfunden)'],
      ['98769', colliding],
    ] as const) {
      await seedDeliveryZoneArea(migrator, t, zone, { postalCode, district });
    }
    await importStreets(
      migrator,
      buildStreetCsv([
        {
          street: 'Kreuzgasse (erfunden)',
          city: 'Testort (erfunden)',
          district: colliding,
          postalCode: '98769',
        },
      ]),
    );
    const ids = await placeIds(t);
    const left = ids[`98769|${colliding}`];

    const listed = await withTenant(t, (tx) => listDeliveryPlaces(tx));
    expect(listed.incomplete).toEqual([{ place_id: left, problem: 'name_collision' }]);
    expect(listed.places.some((p) => p.place_id === left)).toBe(false);

    const suggestions = await withTenant(t, (tx) => suggestDeliveryStreets(tx, 'kreuzgasse'));
    expect(suggestions.map((s) => [s.postal_code, s.place_id])).toEqual([['98769', left]]);
  });
});
