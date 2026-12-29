import { listDeliveryPlaces, readPublicMenu } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedCategory,
  seedClosure,
  seedDeliveryZone,
  seedItem,
  seedMenu,
  seedOpeningHours,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import type { PublicMenu } from '@fluvo/schemas/site';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Was die oeffentliche Karte ausser den Gerichten traegt (ADR 0081 Punkt 4): die Liefergebiete, genau die Zonen, die
// auch die Annahme anbietet (`listDeliveryPlaces`), in derselben Reihenfolge, mit Gebuehr und Mindestbestellwert und
// ohne Zonen-Kennung; dazu der Oeffnungszustand zur hereingereichten Uhr und die Zeitzone des Restaurants. Fehlpflege
// nimmt nur die eine Zone weg. Kein Restaurant sieht Kennungen, Gebiete oder Zeiten eines anderen. Gegen echtes
// PostgreSQL als Laufzeitrolle. Eigene PLZ 9994x bis 9996x, erfundene Namen.

// Dienstag 2026-10-06 (weekday 2) in Europe/Berlin (UTC+2): 12:00, 23:00 und 08:00 Ortszeit.
const TUESDAY_NOON = TUESDAY_NOON_BERLIN;
const TUESDAY_LATE = new Date('2026-10-06T21:00:00.000Z');
const TUESDAY_EARLY = new Date('2026-10-06T06:00:00.000Z');
// Mittwoch und Dienstag darauf, je 11:00 Ortszeit Berlin.
const WEDNESDAY_OPENING = '2026-10-07T09:00:00.000Z';
const TUESDAY_OPENING = '2026-10-06T09:00:00.000Z';
const NEXT_TUESDAY_OPENING = '2026-10-13T09:00:00.000Z';

const CORNER = 'Süd-Ecke (erfunden)';
// Mit Umlaut, damit die NFD-Form andere Zeichen hat.
const DOUBLE = 'Doppel-Wäldchen (erfunden)';

function menuAt(tenantId: string, now: Date): Promise<PublicMenu> {
  return withTenant(tenantId, (tx) => readPublicMenu(tx, { now }));
}

async function archiveZone(migrator: DbClient, tenantId: string, zoneId: string): Promise<void> {
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(`update delivery_zones set archived_at = now() where id = $1`, [zoneId]);
  });
}

async function seedDish(migrator: DbClient, tenantId: string, name: string) {
  const menuId = await seedMenu(migrator, tenantId);
  const category = await seedCategory(migrator, tenantId, menuId, { name: `Karte ${name}` });
  const item = await seedItem(migrator, tenantId, category, { name });
  const variant = await seedVariant(migrator, tenantId, item, {
    name: 'Standard',
    priceCents: 900,
  });
  return { category, item, variant };
}

describe('readPublicMenu: delivery areas, opening state and time zone (real PostgreSQL)', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  describe('delivery areas', () => {
    let shop: string;
    const zone: Record<string, string> = {};
    const terms: Record<string, { fee: number; minimum: number }> = {
      east: { fee: 250, minimum: 1500 },
      south: { fee: 0, minimum: 1000 },
      village: { fee: 400, minimum: 2500 },
      doubleFirst: { fee: 350, minimum: 1200 },
    };

    beforeAll(async () => {
      shop = (await seedTenant(migrator, { name: 'Test-Pizzeria Gebiete (erfunden)' })).id;
      await seedDish(migrator, shop, 'Pizza Gebiet (erfunden)');
      const zones: [
        string,
        string,
        string | null,
        { deliveryFeeCents?: number | null; minOrderCents?: number | null }?,
      ][] = [
        // Angelegt in anderer Reihenfolge, als die Annahme sie anbietet.
        ['village', 'Testdorf (erfunden)', '99942', { deliveryFeeCents: 400, minOrderCents: 2500 }],
        [
          'south',
          'Testviertel-Süd (erfunden)',
          '99941',
          { deliveryFeeCents: 0, minOrderCents: 1000 },
        ],
        [
          'east',
          'Testviertel-Ost (erfunden)',
          '99941',
          { deliveryFeeCents: 250, minOrderCents: 1500 },
        ],
        // Unvollstaendig: ohne Mindestbestellwert bzw. ohne Gebuehr liefert die Zone nicht.
        ['noMinimum', 'Zone ohne Mindestwert (erfunden)', '99943', { minOrderCents: null }],
        ['noFee', 'Zone ohne Gebühr (erfunden)', '99944', { deliveryFeeCents: null }],
        // Archiviert, unten.
        ['archived', 'Altes Viertel (erfunden)', '99945'],
        // Doppelt: zwei Zonen derselben PLZ, deren Namen nur in der Unicode-Form verschieden sind.
        ['cornerOne', CORNER, '99946'],
        ['cornerTwo', CORNER.normalize('NFD'), '99946'],
        // Derselbe Name auf zwei PLZ: Die Annahme bietet die erste an, die zweite nicht.
        [
          'doubleFirst',
          DOUBLE.normalize('NFD'),
          '99947',
          { deliveryFeeCents: 350, minOrderCents: 1200 },
        ],
        ['doubleSecond', DOUBLE, '99948'],
        // Altbestand ohne PLZ und ein Steuerzeichen im Namen.
        ['legacy', 'Altbestand (erfunden)', null],
        ['broken', 'Kaputt\u0007teil (erfunden)', '99949'],
      ];
      for (const [key, name, postalCode, extra] of zones) {
        zone[key] = await seedDeliveryZone(migrator, shop, { name, postalCode, ...extra });
      }
      await archiveZone(migrator, shop, zone.archived ?? '');
    });

    it('offers exactly the places of the order desk, in their order, with fee and minimum order', async () => {
      const menu = await menuAt(shop, TUESDAY_NOON);
      const places = await withTenant(shop, (tx) => listDeliveryPlaces(tx));
      const termsOf = new Map(
        Object.entries(terms).map(([key, value]) => [zone[key], value] as const),
      );
      expect(places.places.map((p) => p.zone_id).sort()).toEqual(
        [zone.east, zone.south, zone.village, zone.doubleFirst].sort(),
      );
      expect(menu.delivery_areas).toEqual(
        places.places.map((place) => ({
          name: place.name,
          postal_code: place.postal_code,
          delivery_fee_cents: termsOf.get(place.zone_id)?.fee,
          min_order_cents: termsOf.get(place.zone_id)?.minimum,
        })),
      );
    });

    it('leaves out incomplete, double, archived and badly kept zones one by one and keeps the menu', async () => {
      const menu = await menuAt(shop, TUESDAY_NOON);
      expect(menu.delivery_areas).toHaveLength(4);
      expect(menu.categories.flatMap((c) => c.items.map((i) => i.name))).toEqual([
        'Pizza Gebiet (erfunden)',
      ]);
      const areas = JSON.stringify(menu.delivery_areas);
      for (const absent of [
        'Zone ohne Mindestwert',
        'Zone ohne Gebühr',
        'Altes Viertel',
        'Süd-Ecke',
        'Altbestand',
        'Kaputt',
        '99943',
        '99944',
        '99945',
        '99946',
        '99948',
        '99949',
      ]) {
        expect(areas).not.toContain(absent);
      }
    });

    it('names no zone id and no delivery time', async () => {
      const menu = await menuAt(shop, TUESDAY_NOON);
      const text = JSON.stringify(menu);
      for (const id of Object.values(zone)) expect(text).not.toContain(id);
      for (const key of ['zone_id', 'delivery_time', 'archived_at'])
        expect(text).not.toContain(key);
      for (const area of menu.delivery_areas) {
        expect(Object.keys(area).sort()).toEqual([
          'delivery_fee_cents',
          'min_order_cents',
          'name',
          'postal_code',
        ]);
      }
    });

    it('gives a restaurant without zones an empty list', async () => {
      const none = (await seedTenant(migrator, { name: 'Test-Imbiss ohne Gebiet (erfunden)' })).id;
      await seedDish(migrator, none, 'Pizza ohne Gebiet (erfunden)');
      expect((await menuAt(none, TUESDAY_NOON)).delivery_areas).toEqual([]);
    });
  });

  describe('opening state at the clock handed in', () => {
    let shop: string;

    beforeAll(async () => {
      shop = (await seedTenant(migrator, { name: 'Test-Pizzeria Uhrzeit (erfunden)' })).id;
      await seedDish(migrator, shop, 'Pizza Uhrzeit (erfunden)');
      for (const weekday of [2, 3]) {
        await seedOpeningHours(migrator, shop, { weekday, openTime: '11:00', closeTime: '22:00' });
      }
    });

    it('is open with the end of the running window, as a time of the restaurant', async () => {
      expect((await menuAt(shop, TUESDAY_NOON)).opening).toEqual({
        open: true,
        open_until: '22:00',
      });
    });

    it('is closed after the window with the next opening, in UTC', async () => {
      expect((await menuAt(shop, TUESDAY_LATE)).opening).toEqual({
        open: false,
        reopens_at: WEDNESDAY_OPENING,
      });
    });

    it('is closed before the window with the opening of the same day', async () => {
      expect((await menuAt(shop, TUESDAY_EARLY)).opening).toEqual({
        open: false,
        reopens_at: TUESDAY_OPENING,
      });
    });

    it('follows a closure: on a holiday the next opening moves on', async () => {
      const closing = (await seedTenant(migrator, { name: 'Test-Pizzeria Urlaub (erfunden)' })).id;
      await seedDish(migrator, closing, 'Pizza Urlaub (erfunden)');
      for (const weekday of [2, 3]) {
        await seedOpeningHours(migrator, closing, {
          weekday,
          openTime: '11:00',
          closeTime: '22:00',
        });
      }
      await seedClosure(migrator, closing, {
        kind: 'urlaub',
        dateFrom: '2026-10-07',
        dateTo: '2026-10-07',
      });
      expect((await menuAt(closing, TUESDAY_LATE)).opening).toEqual({
        open: false,
        reopens_at: NEXT_TUESDAY_OPENING,
      });
    });

    it('is closed without a next opening when no opening hours are kept', async () => {
      const none = (await seedTenant(migrator, { name: 'Test-Imbiss ohne Zeiten (erfunden)' })).id;
      await seedDish(migrator, none, 'Pizza ohne Zeiten (erfunden)');
      expect((await menuAt(none, TUESDAY_NOON)).opening).toEqual({ open: false, reopens_at: null });
    });

    it('names the time zone of the restaurant and reads the opening hours in it', async () => {
      // 11:30 in Berlin, 10:30 in London: dasselbe Fenster 11:00 bis 22:00 ist nur in Berlin offen.
      const at = new Date('2026-10-06T09:30:00.000Z');
      const london = (
        await seedTenant(migrator, {
          name: 'Test-Pizzeria London (erfunden)',
          timezone: 'Europe/London',
        })
      ).id;
      await seedDish(migrator, london, 'Pizza London (erfunden)');
      await seedOpeningHours(migrator, london, {
        weekday: 2,
        openTime: '11:00',
        closeTime: '22:00',
      });

      const inBerlin = await menuAt(shop, at);
      const inLondon = await menuAt(london, at);
      expect([inBerlin.timezone, inBerlin.opening]).toEqual([
        'Europe/Berlin',
        { open: true, open_until: '22:00' },
      ]);
      expect([inLondon.timezone, inLondon.opening]).toEqual([
        'Europe/London',
        { open: false, reopens_at: '2026-10-06T10:00:00.000Z' },
      ]);
    });
  });

  describe('two restaurants', () => {
    it('shows each restaurant its own ids, areas, opening state and time zone, nothing of the other', async () => {
      const a = (await seedTenant(migrator, { name: 'Test-Pizzeria Ufer A (erfunden)' })).id;
      const b = (
        await seedTenant(migrator, {
          name: 'Test-Trattoria Ufer B (erfunden)',
          timezone: 'Europe/London',
        })
      ).id;
      const dishA = await seedDish(migrator, a, 'Pizza Ufer A (erfunden)');
      const dishB = await seedDish(migrator, b, 'Pasta Ufer B (erfunden)');
      const zoneA = await seedDeliveryZone(migrator, a, {
        name: 'Uferviertel A (erfunden)',
        postalCode: '99961',
        deliveryFeeCents: 200,
        minOrderCents: 1200,
      });
      const zoneB = await seedDeliveryZone(migrator, b, {
        name: 'Uferviertel B (erfunden)',
        postalCode: '99962',
        deliveryFeeCents: 450,
        minOrderCents: 2000,
      });
      // Nur B hat Oeffnungszeiten; A bleibt geschlossen ohne naechste Oeffnung.
      await seedOpeningHours(migrator, b, { weekday: 2, openTime: '09:00', closeTime: '23:00' });

      for (const round of [0, 1]) {
        const [ofA, ofB] =
          round === 0
            ? [await menuAt(a, TUESDAY_NOON), await menuAt(b, TUESDAY_NOON)]
            : await Promise.all([menuAt(a, TUESDAY_NOON), menuAt(b, TUESDAY_NOON)]);

        expect(ofA.delivery_areas).toEqual([
          {
            name: 'Uferviertel A (erfunden)',
            postal_code: '99961',
            delivery_fee_cents: 200,
            min_order_cents: 1200,
          },
        ]);
        expect(ofB.delivery_areas).toEqual([
          {
            name: 'Uferviertel B (erfunden)',
            postal_code: '99962',
            delivery_fee_cents: 450,
            min_order_cents: 2000,
          },
        ]);
        expect([ofA.opening, ofA.timezone]).toEqual([
          { open: false, reopens_at: null },
          'Europe/Berlin',
        ]);
        expect([ofB.opening, ofB.timezone]).toEqual([
          { open: true, open_until: '23:00' },
          'Europe/London',
        ]);
        expect(ofA.categories[0]?.items[0]?.id).toBe(dishA.item);
        expect(ofB.categories[0]?.items[0]?.id).toBe(dishB.item);

        const textA = JSON.stringify(ofA);
        const textB = JSON.stringify(ofB);
        for (const fromB of [
          b,
          dishB.item,
          dishB.variant,
          dishB.category,
          zoneB,
          'Ufer B',
          '23:00',
          'London',
        ]) {
          expect(textA).not.toContain(fromB);
        }
        for (const fromA of [
          a,
          dishA.item,
          dishA.variant,
          dishA.category,
          zoneA,
          'Ufer A',
          'Berlin',
        ]) {
          expect(textB).not.toContain(fromA);
        }
      }
    });
  });
});
