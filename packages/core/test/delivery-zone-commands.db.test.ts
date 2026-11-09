import { randomUUID } from 'node:crypto';
import {
  addDeliveryZoneArea,
  archiveDeliveryZone,
  createDeliveryZone,
  createOrder,
  listDeliveryPlaces,
  readDeliveryZones,
  removeDeliveryZoneArea,
  setPickupTime,
  updateDeliveryZone,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateOrderResult } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveDeliveryTerms } from '../src/delivery-terms.js';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Pflege der Lieferzonen im Kern gegen echtes PostgreSQL als `fluvo_app` (FA-17, Q47): Nur der Inhaber schreibt;
// eine Zone braucht Gebuehr und Mindestwert, ein Ort gehoert hoechstens einer Zone, Lieferzeit und Abholzeit liegen
// auf dem Raster des Restaurants. Jede echte Aenderung steht genau einmal im Protokoll, nur mit IDs, Cent und
// Minuten. Die Annahme liest dieselben Tabellen und rechnet sofort mit den neuen Werten. Erfundene Testdaten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000103';
const ANNAHME = 'user:0a22ce00-0000-4000-8000-000000000103';
const owner = { role: 'owner', actor: OWNER } as const;
const annahme = { role: 'annahme', actor: ANNAHME } as const;

const NORTH = {
  name: 'Zone Nord (erfunden)',
  delivery_time_minutes: 30,
  delivery_fee_cents: 250,
  min_order_cents: 1500,
} as const;

type EventRow = { type: string; actor: string; payload: Record<string, unknown> };

describe('delivery zone maintenance commands', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function tenant(label: string): Promise<string> {
    const t = await seedTenant(migrator, { name: `Pizzeria ${label} (erfunden)` });
    return t.id;
  }

  async function events(tenantId: string, prefix: string): Promise<EventRow[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<EventRow>(
        `select type, actor, payload from order_events where type like $1 order by occurred_at, id`,
        [`${prefix}%`],
      );
      return res.rows;
    });
  }

  async function zoneRow(tenantId: string, zoneId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{
        name: string;
        delivery_time_minutes: number | null;
        delivery_fee_cents: number | null;
        min_order_cents: number | null;
        archived_at: Date | null;
      }>(
        `select name, delivery_time_minutes, delivery_fee_cents, min_order_cents, archived_at
           from delivery_zones where id = $1`,
        [zoneId],
      );
      return res.rows[0];
    });
  }

  async function areasOf(tenantId: string, zoneId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{
        id: string;
        postal_code: string;
        district: string | null;
      }>(
        `select id, postal_code, district from delivery_zone_areas
          where zone_id = $1 and archived_at is null
          order by postal_code, district nulls first`,
        [zoneId],
      );
      return res.rows;
    });
  }

  // Entfernte Orte bleiben als Zeile stehen (kein DELETE fuer fluvo_app), nur archiviert.
  async function archivedAreasOf(tenantId: string, zoneId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ id: string }>(
        `select id from delivery_zone_areas where zone_id = $1 and archived_at is not null`,
        [zoneId],
      );
      return res.rows.map((r) => r.id);
    });
  }

  async function created(
    tenantId: string,
    areas: { postal_code: string; district?: string | null }[],
  ) {
    const result = await withTenant(tenantId, (tx) =>
      createDeliveryZone(tx, { ...owner, ...NORTH, areas }, deps),
    );
    if (!result.ok) throw new Error(`setup createDeliveryZone failed: ${result.error}`);
    return result.zoneId;
  }

  describe('createDeliveryZone', () => {
    it('lets the owner create a zone with its places and logs one event without names', async () => {
      const t = await tenant('Zone anlegen');
      const result = await withTenant(t, (tx) =>
        createDeliveryZone(
          tx,
          {
            ...owner,
            ...NORTH,
            areas: [
              { postal_code: '99901', district: 'Testdorf (erfunden)' },
              { postal_code: '99902' },
            ],
          },
          deps,
        ),
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(await zoneRow(t, result.zoneId)).toMatchObject({
        name: NORTH.name,
        delivery_time_minutes: 30,
        delivery_fee_cents: 250,
        min_order_cents: 1500,
        archived_at: null,
      });
      const areas = await areasOf(t, result.zoneId);
      expect(areas.map((a) => [a.postal_code, a.district])).toEqual([
        ['99901', 'Testdorf (erfunden)'],
        ['99902', null],
      ]);
      const logged = await events(t, 'delivery_zone.');
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatchObject({ type: 'delivery_zone.created', actor: OWNER });
      expect(logged[0]?.payload).toEqual({
        zone_id: result.zoneId,
        area_ids: expect.arrayContaining(areas.map((a) => a.id)),
        delivery_time_minutes: 30,
        delivery_fee_cents: 250,
        min_order_cents: 1500,
      });
      expect(JSON.stringify(logged[0]?.payload)).not.toContain('Testdorf');
    });

    it('accepts a zone without a delivery time (FA-17 1a)', async () => {
      const t = await tenant('Ohne Lieferzeit');
      const result = await withTenant(t, (tx) =>
        createDeliveryZone(
          tx,
          { ...owner, ...NORTH, delivery_time_minutes: null, areas: [{ postal_code: '99990' }] },
          deps,
        ),
      );
      expect(result.ok).toBe(true);
    });

    it('rejects a zone without fee or minimum (Q47) and writes nothing', async () => {
      const t = await tenant('Ohne Gebuehr');
      const input: unknown = {
        ...owner,
        ...NORTH,
        delivery_fee_cents: null,
        areas: [{ postal_code: '99990' }],
      };
      const result = await withTenant(t, (tx) =>
        // @ts-expect-error -- absichtlich ohne Gebuehr: der Kern prueft die Eingabe selbst
        createDeliveryZone(tx, input, deps),
      );
      expect(result).toEqual({ ok: false, error: 'invalid_input' });
      expect(await events(t, 'delivery_zone.')).toEqual([]);
    });

    it('rejects a delivery time off the raster of the restaurant', async () => {
      const t = await tenant('Raster');
      // Standard-Raster 15 Min bis 2 Std: 37 liegt daneben, 135 darueber.
      for (const minutes of [37, 135]) {
        const result = await withTenant(t, (tx) =>
          createDeliveryZone(
            tx,
            {
              ...owner,
              ...NORTH,
              delivery_time_minutes: minutes,
              areas: [{ postal_code: '99990' }],
            },
            deps,
          ),
        );
        expect(result).toEqual({ ok: false, error: 'off_raster' });
      }
      expect(await events(t, 'delivery_zone.')).toEqual([]);
    });

    it('rejects a place another zone already has, compared like the zone assignment', async () => {
      const t = await tenant('Doppelt');
      const first = await created(t, [{ postal_code: '99901', district: 'Mitte (erfunden)' }]);
      const result = await withTenant(t, (tx) =>
        createDeliveryZone(
          tx,
          {
            ...owner,
            ...NORTH,
            name: 'Zone Sued (erfunden)',
            areas: [
              { postal_code: '99902' },
              { postal_code: '999 01', district: ' MITTE (erfunden)' },
            ],
          },
          deps,
        ),
      );
      expect(result).toEqual({ ok: false, error: 'area_taken', zone_id: first, area_index: 1 });
      expect(await events(t, 'delivery_zone.')).toHaveLength(1);
    });

    it('rejects a new zone without any place and writes nothing', async () => {
      const t = await tenant('Ohne Ort');
      const result = await withTenant(t, (tx) =>
        createDeliveryZone(tx, { ...owner, ...NORTH, areas: [] }, deps),
      );
      expect(result).toEqual({ ok: false, error: 'invalid_input' });
      expect(await events(t, 'delivery_zone.')).toEqual([]);
    });

    it('rejects the same place twice in one new zone', async () => {
      const t = await tenant('Doppelt im Blatt');
      const result = await withTenant(t, (tx) =>
        createDeliveryZone(
          tx,
          { ...owner, ...NORTH, areas: [{ postal_code: '99901' }, { postal_code: '99901' }] },
          deps,
        ),
      );
      expect(result).toEqual({ ok: false, error: 'invalid_input' });
    });

    it('lets a whole postal code and one of its districts live in two zones (the more precise wins)', async () => {
      const t = await tenant('Genauer');
      await created(t, [{ postal_code: '99901' }]);
      const result = await withTenant(t, (tx) =>
        createDeliveryZone(
          tx,
          { ...owner, ...NORTH, areas: [{ postal_code: '99901', district: 'Mitte (erfunden)' }] },
          deps,
        ),
      );
      expect(result.ok).toBe(true);
    });

    it('forbids the annahme role and writes nothing', async () => {
      const t = await tenant('Annahme anlegen');
      const result = await withTenant(t, (tx) =>
        createDeliveryZone(tx, { ...annahme, ...NORTH, areas: [{ postal_code: '99990' }] }, deps),
      );
      expect(result).toEqual({ ok: false, error: 'forbidden' });
      expect(await events(t, 'delivery_zone.')).toEqual([]);
    });
  });

  describe('updateDeliveryZone', () => {
    it('changes the values, logs from and to, and the order quote uses them at once', async () => {
      const t = await tenant('Werte aendern');
      const zoneId = await created(t, [{ postal_code: '99911' }]);
      const result = await withTenant(t, (tx) =>
        updateDeliveryZone(
          tx,
          { ...owner, zone_id: zoneId, delivery_fee_cents: 300, delivery_time_minutes: 45 },
          deps,
        ),
      );
      expect(result).toEqual({ ok: true, changed: true });
      const terms = await withTenant(t, (tx) => resolveDeliveryTerms(tx, { postal_code: '99911' }));
      expect(terms).toMatchObject({
        ok: true,
        terms: { zone_id: zoneId, delivery_fee_cents: 300, delivery_time_minutes: 45 },
      });
      const logged = await events(t, 'delivery_zone.updated');
      expect(logged).toHaveLength(1);
      expect(logged[0]?.payload).toEqual({
        zone_id: zoneId,
        name_changed: false,
        delivery_time_from: 30,
        delivery_time_to: 45,
        delivery_fee_from: 250,
        delivery_fee_to: 300,
        min_order_from: 1500,
        min_order_to: 1500,
      });
    });

    it('writes no event when nothing changes', async () => {
      const t = await tenant('Gleich');
      const zoneId = await created(t, [{ postal_code: '99990' }]);
      const result = await withTenant(t, (tx) =>
        updateDeliveryZone(tx, { ...owner, zone_id: zoneId, delivery_fee_cents: 250 }, deps),
      );
      expect(result).toEqual({ ok: true, changed: false });
      expect(await events(t, 'delivery_zone.updated')).toEqual([]);
    });

    it('makes an incomplete zone complete, but never leaves it incomplete (Q47)', async () => {
      const t = await tenant('Unvollstaendig');
      const zoneId = await seedDeliveryZone(migrator, t, { deliveryFeeCents: null });
      const rename = await withTenant(t, (tx) =>
        updateDeliveryZone(tx, { ...owner, zone_id: zoneId, name: 'Neu (erfunden)' }, deps),
      );
      expect(rename).toEqual({ ok: false, error: 'values_missing' });
      const fix = await withTenant(t, (tx) =>
        updateDeliveryZone(tx, { ...owner, zone_id: zoneId, delivery_fee_cents: 0 }, deps),
      );
      expect(fix).toEqual({ ok: true, changed: true });
      expect((await zoneRow(t, zoneId))?.delivery_fee_cents).toBe(0);
    });

    it('rejects a delivery time off the raster', async () => {
      const t = await tenant('Raster aendern');
      const zoneId = await created(t, [{ postal_code: '99990' }]);
      const result = await withTenant(t, (tx) =>
        updateDeliveryZone(tx, { ...owner, zone_id: zoneId, delivery_time_minutes: 40 }, deps),
      );
      expect(result).toEqual({ ok: false, error: 'off_raster' });
    });

    it('forbids the annahme role', async () => {
      const t = await tenant('Annahme aendern');
      const zoneId = await created(t, [{ postal_code: '99990' }]);
      const result = await withTenant(t, (tx) =>
        updateDeliveryZone(tx, { ...annahme, zone_id: zoneId, delivery_fee_cents: 0 }, deps),
      );
      expect(result).toEqual({ ok: false, error: 'forbidden' });
      expect((await zoneRow(t, zoneId))?.delivery_fee_cents).toBe(250);
    });
  });

  describe('places', () => {
    it('adds a place, offers it to the annahme at once and logs it', async () => {
      const t = await tenant('Ort dazu');
      const zoneId = await created(t, [{ postal_code: '99990' }]);
      const result = await withTenant(t, (tx) =>
        addDeliveryZoneArea(
          tx,
          { ...owner, zone_id: zoneId, postal_code: '99921', district: 'Neudorf (erfunden)' },
          deps,
        ),
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const places = await withTenant(t, (tx) => listDeliveryPlaces(tx));
      expect(places.places.map((p) => p.place_id)).toContain(result.areaId);
      expect(await events(t, 'delivery_zone.area_added')).toEqual([
        {
          type: 'delivery_zone.area_added',
          actor: OWNER,
          payload: {
            zone_id: zoneId,
            area_id: result.areaId,
            postal_code: '99921',
            district: 'Neudorf (erfunden)',
          },
        },
      ]);
    });

    it('rejects a place that already belongs to a zone and names that zone', async () => {
      const t = await tenant('Ort doppelt');
      const north = await created(t, [{ postal_code: '99902', district: 'Musterdorf (erfunden)' }]);
      const south = await created(t, [{ postal_code: '99909' }]);
      for (const zone of [south, north]) {
        const result = await withTenant(t, (tx) =>
          addDeliveryZoneArea(
            tx,
            { ...owner, zone_id: zone, postal_code: '99902', district: 'musterdorf (erfunden) ' },
            deps,
          ),
        );
        expect(result).toEqual({ ok: false, error: 'area_taken', zone_id: north });
      }
      expect(await events(t, 'delivery_zone.area_added')).toEqual([]);
    });

    it('removes a place: the address is then outside, and the removal is logged', async () => {
      const t = await tenant('Ort weg');
      const zoneId = await created(t, [{ postal_code: '99931' }]);
      const [area] = await areasOf(t, zoneId);
      if (area === undefined) throw new Error('setup: place missing');
      const result = await withTenant(t, (tx) =>
        removeDeliveryZoneArea(tx, { ...owner, area_id: area.id }, deps),
      );
      expect(result).toEqual({ ok: true, changed: true });
      expect(await archivedAreasOf(t, zoneId)).toEqual([area.id]);
      const terms = await withTenant(t, (tx) => resolveDeliveryTerms(tx, { postal_code: '99931' }));
      expect(terms).toEqual({ ok: false, error: 'outside_delivery_area' });
      const places = await withTenant(t, (tx) => listDeliveryPlaces(tx));
      expect(places.places.map((p) => p.place_id)).not.toContain(area.id);
      expect(places.incomplete.map((p) => p.place_id)).not.toContain(area.id);
      const read = await withTenant(t, (tx) => readDeliveryZones(tx));
      expect(read.zones.find((z) => z.id === zoneId)?.areas).toEqual([]);
      expect(await events(t, 'delivery_zone.area_removed')).toEqual([
        {
          type: 'delivery_zone.area_removed',
          actor: OWNER,
          payload: { zone_id: zoneId, area_id: area.id, postal_code: '99931', district: null },
        },
      ]);
      const again = await withTenant(t, (tx) =>
        removeDeliveryZoneArea(tx, { ...owner, area_id: area.id }, deps),
      );
      expect(again).toEqual({ ok: false, error: 'not_found' });
    });

    it('gives the place free again after removing it', async () => {
      const t = await tenant('Ort frei');
      const first = await created(t, [{ postal_code: '99932' }]);
      const second = await created(t, [{ postal_code: '99933' }]);
      const [area] = await areasOf(t, first);
      if (area === undefined) throw new Error('setup: place missing');
      await withTenant(t, (tx) => removeDeliveryZoneArea(tx, { ...owner, area_id: area.id }, deps));
      const moved = await withTenant(t, (tx) =>
        addDeliveryZoneArea(tx, { ...owner, zone_id: second, postal_code: '99932' }, deps),
      );
      expect(moved.ok).toBe(true);
      if (!moved.ok) return;
      const terms = await withTenant(t, (tx) => resolveDeliveryTerms(tx, { postal_code: '99932' }));
      expect(terms).toMatchObject({ ok: true, terms: { zone_id: second } });
    });

    it('lets the same zone take a removed place back', async () => {
      const t = await tenant('Ort zurueck');
      const zoneId = await created(t, [{ postal_code: '99934', district: 'Altort (erfunden)' }]);
      const [area] = await areasOf(t, zoneId);
      if (area === undefined) throw new Error('setup: place missing');
      await withTenant(t, (tx) => removeDeliveryZoneArea(tx, { ...owner, area_id: area.id }, deps));
      const back = await withTenant(t, (tx) =>
        addDeliveryZoneArea(
          tx,
          { ...owner, zone_id: zoneId, postal_code: '99934', district: 'altort (erfunden)' },
          deps,
        ),
      );
      expect(back.ok).toBe(true);
      expect(await areasOf(t, zoneId)).toHaveLength(1);
    });
  });

  describe('archiveDeliveryZone', () => {
    it('removes the zone with its places, keeps the zone of a taken order, and is idempotent', async () => {
      const t = await tenant('Zone weg');
      await seedAlwaysOpen(migrator, t);
      const tree = await seedMenuTree(migrator, t);
      const item = await seedOrderableItem(migrator, t, tree.categoryId, { priceCents: 1600 });
      const zoneId = await created(t, [{ postal_code: '99941' }]);
      const order = await withTenant<CreateOrderResult>(t, (tx) =>
        createOrder(
          tx,
          {
            order_type: 'delivery',
            channel: 'manual',
            actor: OWNER,
            idempotency_key: `zone-${randomUUID()}`,
            items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
            delivery_address: { street: 'Teststraße', house_number: '1', postal_code: '99941' },
          },
          deps,
        ),
      );
      if (!order.ok) throw new Error(`setup createOrder failed: ${order.error}`);

      const result = await withTenant(t, (tx) =>
        archiveDeliveryZone(tx, { ...owner, zone_id: zoneId }, deps),
      );
      expect(result).toEqual({ ok: true, changed: true });
      expect((await zoneRow(t, zoneId))?.archived_at).not.toBeNull();
      expect(await areasOf(t, zoneId)).toEqual([]);
      expect(await archivedAreasOf(t, zoneId)).toHaveLength(1);
      const outside = await withTenant(t, (tx) =>
        resolveDeliveryTerms(tx, { postal_code: '99941' }),
      );
      expect(outside).toEqual({ ok: false, error: 'outside_delivery_area' });
      const reused = await withTenant(t, (tx) =>
        createDeliveryZone(
          tx,
          { ...owner, ...NORTH, name: 'Zone neu (erfunden)', areas: [{ postal_code: '99941' }] },
          deps,
        ),
      );
      expect(reused.ok).toBe(true);
      const kept = await runAsTenant(migrator, t, async () => {
        const res = await migrator.query<{ delivery_zone_id: string; delivery_fee_cents: number }>(
          `select delivery_zone_id, delivery_fee_cents from orders where id = $1`,
          [order.order_id],
        );
        return res.rows[0];
      });
      expect(kept).toEqual({ delivery_zone_id: zoneId, delivery_fee_cents: 250 });
      const read = await withTenant(t, (tx) => readDeliveryZones(tx));
      expect(read.zones.map((z) => z.id)).not.toContain(zoneId);

      const again = await withTenant(t, (tx) =>
        archiveDeliveryZone(tx, { ...owner, zone_id: zoneId }, deps),
      );
      expect(again).toEqual({ ok: true, changed: false });
      expect(await events(t, 'delivery_zone.archived')).toHaveLength(1);
      const change = await withTenant(t, (tx) =>
        updateDeliveryZone(tx, { ...owner, zone_id: zoneId, delivery_fee_cents: 0 }, deps),
      );
      expect(change).toEqual({ ok: false, error: 'not_found' });
    });
  });

  describe('setPickupTime', () => {
    it('sets the pickup time on the raster, logs from and to, and the order preview reads it', async () => {
      const t = await tenant('Abholzeit');
      const result = await withTenant(t, (tx) =>
        setPickupTime(tx, { ...owner, pickup_time_minutes: 30 }),
      );
      expect(result).toEqual({ ok: true, changed: true });
      const read = await withTenant(t, (tx) => readDeliveryZones(tx));
      expect(read.pickup_time_minutes).toBe(30);
      expect(await events(t, 'pickup_time.')).toEqual([
        { type: 'pickup_time.changed', actor: OWNER, payload: { from: 20, to: 30 } },
      ]);
      const same = await withTenant(t, (tx) =>
        setPickupTime(tx, { ...owner, pickup_time_minutes: 30 }),
      );
      expect(same).toEqual({ ok: true, changed: false });
    });

    it.each([25, 70])('rejects %s minutes off the pickup raster', async (minutes) => {
      const t = await tenant(`Abholraster ${minutes}`);
      const result = await withTenant(t, (tx) =>
        setPickupTime(tx, { ...owner, pickup_time_minutes: minutes }),
      );
      expect(result).toEqual({ ok: false, error: 'off_raster' });
    });

    it('forbids the annahme role', async () => {
      const t = await tenant('Abholzeit Annahme');
      const result = await withTenant(t, (tx) =>
        setPickupTime(tx, { ...annahme, pickup_time_minutes: 30 }),
      );
      expect(result).toEqual({ ok: false, error: 'forbidden' });
    });
  });

  describe('readDeliveryZones', () => {
    it('lists the zones with places, raster, pickup time and the notes of the places', async () => {
      const t = await tenant('Lesen');
      const complete = await created(t, [{ postal_code: '99951' }]);
      const incomplete = await seedDeliveryZone(migrator, t, {
        name: 'Zone ohne Mindestwert (erfunden)',
        minOrderCents: null,
      });
      await seedDeliveryZoneArea(migrator, t, incomplete, { postalCode: '99952' });
      const read = await withTenant(t, (tx) => readDeliveryZones(tx));
      expect(read.zones.map((z) => z.id).sort()).toEqual([complete, incomplete].sort());
      expect(read.zones.find((z) => z.id === incomplete)).toMatchObject({
        min_order_cents: null,
        delivery_fee_cents: 250,
      });
      expect(read.incomplete).toEqual([
        expect.objectContaining({ zone_id: incomplete, problem: 'zone_incomplete' }),
      ]);
      expect(read.pickup_time_minutes).toBe(20);
      expect(read.delivery_raster_minutes).toEqual([15, 30, 45, 60, 75, 90, 105, 120]);
      expect(read.pickup_raster_minutes).toEqual([10, 20, 30, 40, 50, 60]);
    });

    it('leaves a zone that breaks its form out with a note instead of failing', async () => {
      const t = await tenant('Kaputt');
      const broken = await seedDeliveryZone(migrator, t, { name: 'x'.repeat(101) });
      const fine = await created(t, [{ postal_code: '99953' }]);
      const read = await withTenant(t, (tx) => readDeliveryZones(tx));
      expect(read.zones.map((z) => z.id)).toEqual([fine]);
      expect(read.incomplete).toContainEqual({ zone_id: broken, problem: 'invalid_zone' });
    });
  });

  describe('two tenants', () => {
    it('treats a zone or place of another tenant as unknown and changes nothing there', async () => {
      const a = await tenant('Zwei A');
      const b = await tenant('Zwei B');
      const zoneB = await created(b, [{ postal_code: '99961' }]);
      const [areaB] = await areasOf(b, zoneB);
      if (areaB === undefined) throw new Error('setup: place missing');

      const results = await withTenant(a, async (tx) => [
        await updateDeliveryZone(tx, { ...owner, zone_id: zoneB, delivery_fee_cents: 0 }, deps),
        await addDeliveryZoneArea(tx, { ...owner, zone_id: zoneB, postal_code: '99962' }, deps),
        await removeDeliveryZoneArea(tx, { ...owner, area_id: areaB.id }, deps),
        await archiveDeliveryZone(tx, { ...owner, zone_id: zoneB }, deps),
      ]);
      expect(results).toEqual([
        { ok: false, error: 'not_found' },
        { ok: false, error: 'not_found' },
        { ok: false, error: 'not_found' },
        { ok: false, error: 'not_found' },
      ]);
      expect(await zoneRow(b, zoneB)).toMatchObject({ delivery_fee_cents: 250, archived_at: null });
      expect(await areasOf(b, zoneB)).toHaveLength(1);
      expect(await events(a, 'delivery_zone.')).toEqual([]);
      expect(await events(b, 'delivery_zone.')).toHaveLength(1);
    });

    it('lets two tenants keep the same place, and each reads only its own zones', async () => {
      const a = await tenant('Gleicher Ort A');
      const b = await tenant('Gleicher Ort B');
      const zoneA = await created(a, [{ postal_code: '99971' }]);
      const zoneB = await created(b, [{ postal_code: '99971' }]);
      const readA = await withTenant(a, (tx) => readDeliveryZones(tx));
      expect(readA.zones.map((z) => z.id)).toEqual([zoneA]);
      expect(zoneB).not.toBe(zoneA);
    });

    it('sets the pickup time only for the own restaurant', async () => {
      const a = await tenant('Abholung A');
      const b = await tenant('Abholung B');
      await withTenant(a, (tx) => setPickupTime(tx, { ...owner, pickup_time_minutes: 40 }));
      const readB = await withTenant(b, (tx) => readDeliveryZones(tx));
      expect(readB.pickup_time_minutes).toBe(20);
    });
  });
});
