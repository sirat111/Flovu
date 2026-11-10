import { randomUUID } from 'node:crypto';
import {
  archiveDeliveryZone,
  createDeliveryZone,
  createOrder,
  listDeliveryPlaces,
  readDeliveryZones,
  setPickupTime,
  updateDeliveryZone,
} from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedDeliveryZone,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateOrderResult } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveDeliveryTerms } from '../src/delivery-terms.js';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Pflege der Lieferzonen im Kern gegen echtes PostgreSQL als `fluvo_app` (FA-17, Q47, ADR 0053): Nur der Inhaber
// schreibt. Eine Zone ist ein benannter Ortsteil mit genau einer PLZ und braucht Gebuehr und Mindestwert; ihr Name ist
// im Restaurant eindeutig, mehrere Zonen duerfen dieselbe PLZ haben. Lieferzeit und Abholzeit liegen auf dem Raster
// des Restaurants. Jede echte Aenderung steht genau einmal im Protokoll, mit IDs, PLZ, Cent und Minuten, nie mit dem
// Namen. Die Annahme liest dieselben Tabellen und rechnet sofort mit den neuen Werten. Erfundene Testdaten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000103';
const ANNAHME = 'user:0a22ce00-0000-4000-8000-000000000103';
const owner = { role: 'owner', actor: OWNER } as const;
const annahme = { role: 'annahme', actor: ANNAHME } as const;

const NORTH = {
  name: 'Neudorf/Nord (erfunden)',
  postal_code: '99901',
  delivery_time_minutes: 30,
  delivery_fee_cents: 250,
  min_order_cents: 1500,
} as const;
const SOUTH_NAME = 'Neudorf/Süd (erfunden)';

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
        postal_code: string | null;
        delivery_time_minutes: number | null;
        delivery_fee_cents: number | null;
        min_order_cents: number | null;
        archived_at: Date | null;
      }>(
        `select name, postal_code, delivery_time_minutes, delivery_fee_cents, min_order_cents,
                archived_at
           from delivery_zones where id = $1`,
        [zoneId],
      );
      return res.rows[0];
    });
  }

  async function created(
    tenantId: string,
    zone: { readonly name: string; readonly postal_code: string },
  ): Promise<string> {
    const result = await withTenant(tenantId, (tx) =>
      createDeliveryZone(tx, { ...owner, ...NORTH, ...zone }, deps),
    );
    if (!result.ok) throw new Error(`setup createDeliveryZone failed: ${result.error}`);
    return result.zoneId;
  }

  describe('createDeliveryZone', () => {
    it('lets the owner create a zone with its postal code and logs one event without the name', async () => {
      const t = await tenant('Zone anlegen');
      const result = await withTenant(t, (tx) =>
        createDeliveryZone(tx, { ...owner, ...NORTH }, deps),
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(await zoneRow(t, result.zoneId)).toMatchObject({
        name: NORTH.name,
        postal_code: '99901',
        delivery_time_minutes: 30,
        delivery_fee_cents: 250,
        min_order_cents: 1500,
        archived_at: null,
      });
      const logged = await events(t, 'delivery_zone.');
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatchObject({ type: 'delivery_zone.created', actor: OWNER });
      expect(logged[0]?.payload).toEqual({
        zone_id: result.zoneId,
        postal_code: '99901',
        delivery_time_minutes: 30,
        delivery_fee_cents: 250,
        min_order_cents: 1500,
      });
      expect(JSON.stringify(logged[0]?.payload)).not.toContain('Neudorf');
    });

    it('accepts a zone without a delivery time (FA-17 1a)', async () => {
      const t = await tenant('Ohne Lieferzeit');
      const result = await withTenant(t, (tx) =>
        createDeliveryZone(tx, { ...owner, ...NORTH, delivery_time_minutes: null }, deps),
      );
      expect(result.ok).toBe(true);
    });

    it('rejects a zone without fee or minimum (Q47) and writes nothing', async () => {
      const t = await tenant('Ohne Gebuehr');
      const input: unknown = { ...owner, ...NORTH, delivery_fee_cents: null };
      const result = await withTenant(t, (tx) =>
        // @ts-expect-error -- absichtlich ohne Gebuehr: der Kern prueft die Eingabe selbst
        createDeliveryZone(tx, input, deps),
      );
      expect(result).toEqual({ ok: false, error: 'invalid_input' });
      expect(await events(t, 'delivery_zone.')).toEqual([]);
    });

    it('rejects a zone without a postal code and writes nothing', async () => {
      const t = await tenant('Ohne PLZ');
      const { postal_code: _postal, ...withoutPostal } = NORTH;
      const input: unknown = { ...owner, ...withoutPostal };
      const result = await withTenant(t, (tx) =>
        // @ts-expect-error -- absichtlich ohne PLZ: der Kern prueft die Eingabe selbst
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
          createDeliveryZone(tx, { ...owner, ...NORTH, delivery_time_minutes: minutes }, deps),
        );
        expect(result).toEqual({ ok: false, error: 'off_raster' });
      }
      expect(await events(t, 'delivery_zone.')).toEqual([]);
    });

    it('lets two zones share a postal code, told apart by their names', async () => {
      const t = await tenant('Gleiche PLZ');
      const north = await created(t, { name: NORTH.name, postal_code: '99901' });
      const south = await created(t, { name: SOUTH_NAME, postal_code: '999 01' });
      const terms = await withTenant(t, async (tx) => [
        await resolveDeliveryTerms(tx, { postal_code: '99901', city_district: NORTH.name }),
        await resolveDeliveryTerms(tx, {
          postal_code: '99901',
          city_district: 'neudorf/süd (erfunden)',
        }),
        await resolveDeliveryTerms(tx, { postal_code: '99901' }),
      ]);
      expect(terms).toEqual([
        expect.objectContaining({ ok: true, terms: expect.objectContaining({ zone_id: north }) }),
        expect.objectContaining({ ok: true, terms: expect.objectContaining({ zone_id: south }) }),
        // Ohne Namen ist die geteilte PLZ mehrdeutig: nichts raten.
        { ok: false, error: 'outside_delivery_area' },
      ]);
    });

    it('rejects a name another active zone has, compared like the zone assignment, and names that zone', async () => {
      const t = await tenant('Doppelt');
      const first = await created(t, { name: SOUTH_NAME, postal_code: '99901' });
      // Andere Gross-/Kleinschreibung, Rand-Leerraum und das ü als u mit kombinierendem Trema.
      for (const name of [' neudorf/SÜD (erfunden) ', 'Neudorf/Su\u0308d (erfunden)']) {
        const result = await withTenant(t, (tx) =>
          createDeliveryZone(tx, { ...owner, ...NORTH, name, postal_code: '99902' }, deps),
        );
        expect(result).toEqual({ ok: false, error: 'name_taken', zone_id: first });
      }
      expect(await events(t, 'delivery_zone.')).toHaveLength(1);
    });

    it('answers name_taken, not an error, when two sessions create the same name at the same time', async () => {
      const t = await tenant('Gleichzeitig');
      let release = (): void => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let markCreated = (): void => {};
      const firstCreated = new Promise<void>((resolve) => {
        markCreated = resolve;
      });
      // Die erste Sitzung legt an und haelt ihre Transaktion offen.
      const first = withTenant(t, async (tx) => {
        const result = await createDeliveryZone(tx, { ...owner, ...NORTH }, deps);
        markCreated();
        await gate;
        return result;
      });
      await firstCreated;
      // Die zweite sieht den Namen noch nicht und wartet am Unique-Index auf die erste.
      let markPid = (_pid: number): void => {};
      const pidKnown = new Promise<number>((resolve) => {
        markPid = resolve;
      });
      const second = withTenant(t, async (tx) => {
        const res = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
        markPid(Number(res.rows[0]?.pid));
        return createDeliveryZone(
          tx,
          { ...owner, ...NORTH, name: ' neudorf/NORD (erfunden)', postal_code: '99902' },
          deps,
        );
      });
      const pid = await pidKnown;
      try {
        for (let tries = 0; ; tries += 1) {
          const waiting = await migrator.query(
            // Am Unique-Index wartet sie auf das Ende der ersten Transaktion.
            `select 1 from pg_locks where pid = $1 and not granted and locktype = 'transactionid'`,
            [pid],
          );
          if (waiting.rows.length > 0) break;
          if (tries > 500) throw new Error('Die zweite Sitzung wartet nie auf die erste');
        }
      } finally {
        release();
      }
      const created = await first;
      if (!created.ok) throw new Error(`setup createDeliveryZone failed: ${created.error}`);
      expect(await second).toEqual({ ok: false, error: 'name_taken', zone_id: created.zoneId });
      expect(await events(t, 'delivery_zone.')).toHaveLength(1);
    });

    it('frees the name of an archived zone', async () => {
      const t = await tenant('Name frei');
      const old = await created(t, { name: 'Altdorf (erfunden)', postal_code: '99903' });
      await withTenant(t, (tx) => archiveDeliveryZone(tx, { ...owner, zone_id: old }, deps));
      const result = await withTenant(t, (tx) =>
        createDeliveryZone(
          tx,
          { ...owner, ...NORTH, name: 'Altdorf (erfunden)', postal_code: '99903' },
          deps,
        ),
      );
      expect(result.ok).toBe(true);
    });

    it('forbids the annahme role and writes nothing', async () => {
      const t = await tenant('Annahme anlegen');
      const result = await withTenant(t, (tx) =>
        createDeliveryZone(tx, { ...annahme, ...NORTH }, deps),
      );
      expect(result).toEqual({ ok: false, error: 'forbidden' });
      expect(await events(t, 'delivery_zone.')).toEqual([]);
    });
  });

  describe('updateDeliveryZone', () => {
    it('changes the values, logs from and to, and the order quote uses them at once', async () => {
      const t = await tenant('Werte aendern');
      const zoneId = await created(t, { name: NORTH.name, postal_code: '99911' });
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

    it('moves a zone to another postal code and logs from and to', async () => {
      const t = await tenant('PLZ wechseln');
      const zoneId = await created(t, { name: NORTH.name, postal_code: '99912' });
      const result = await withTenant(t, (tx) =>
        updateDeliveryZone(tx, { ...owner, zone_id: zoneId, postal_code: ' 99913 ' }, deps),
      );
      expect(result).toEqual({ ok: true, changed: true });
      expect((await zoneRow(t, zoneId))?.postal_code).toBe('99913');
      const terms = await withTenant(t, async (tx) => [
        await resolveDeliveryTerms(tx, { postal_code: '99912' }),
        await resolveDeliveryTerms(tx, { postal_code: '99913' }),
      ]);
      expect(terms).toEqual([
        { ok: false, error: 'outside_delivery_area' },
        expect.objectContaining({ ok: true, terms: expect.objectContaining({ zone_id: zoneId }) }),
      ]);
      const logged = await events(t, 'delivery_zone.updated');
      expect(logged).toHaveLength(1);
      expect(logged[0]?.payload).toMatchObject({
        zone_id: zoneId,
        postal_code_from: '99912',
        postal_code_to: '99913',
      });
    });

    it('gives an old zone without a postal code its first one', async () => {
      const t = await tenant('Erste PLZ');
      const zoneId = await seedDeliveryZone(migrator, t, { name: 'Altbestand (erfunden)' });
      const result = await withTenant(t, (tx) =>
        updateDeliveryZone(tx, { ...owner, zone_id: zoneId, postal_code: '99914' }, deps),
      );
      expect(result).toEqual({ ok: true, changed: true });
      expect((await events(t, 'delivery_zone.updated'))[0]?.payload).toMatchObject({
        postal_code_from: null,
        postal_code_to: '99914',
      });
    });

    it('writes no event when nothing changes, also not for the same postal code', async () => {
      const t = await tenant('Gleich');
      const zoneId = await created(t, { name: NORTH.name, postal_code: '99990' });
      for (const change of [{ delivery_fee_cents: 250 }, { postal_code: ' 99990' }]) {
        const result = await withTenant(t, (tx) =>
          updateDeliveryZone(tx, { ...owner, zone_id: zoneId, ...change }, deps),
        );
        expect(result).toEqual({ ok: true, changed: false });
      }
      expect(await events(t, 'delivery_zone.updated')).toEqual([]);
    });

    it('rejects the name of another active zone, but lets a zone change the case of its own name', async () => {
      const t = await tenant('Umbenennen');
      const north = await created(t, { name: NORTH.name, postal_code: '99915' });
      const south = await created(t, { name: SOUTH_NAME, postal_code: '99915' });
      const taken = await withTenant(t, (tx) =>
        updateDeliveryZone(tx, { ...owner, zone_id: south, name: 'NEUDORF/NORD (erfunden)' }, deps),
      );
      expect(taken).toEqual({ ok: false, error: 'name_taken', zone_id: north });
      const own = await withTenant(t, (tx) =>
        updateDeliveryZone(tx, { ...owner, zone_id: south, name: 'Neudorf/SÜD (erfunden)' }, deps),
      );
      expect(own).toEqual({ ok: true, changed: true });
      expect(await events(t, 'delivery_zone.updated')).toEqual([
        expect.objectContaining({ payload: expect.objectContaining({ name_changed: true }) }),
      ]);
    });

    it('makes an incomplete zone complete, but never leaves it incomplete (Q47)', async () => {
      const t = await tenant('Unvollstaendig');
      const zoneId = await seedDeliveryZone(migrator, t, {
        postalCode: '99916',
        deliveryFeeCents: null,
      });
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
      const zoneId = await created(t, { name: NORTH.name, postal_code: '99990' });
      const result = await withTenant(t, (tx) =>
        updateDeliveryZone(tx, { ...owner, zone_id: zoneId, delivery_time_minutes: 40 }, deps),
      );
      expect(result).toEqual({ ok: false, error: 'off_raster' });
    });

    it('forbids the annahme role', async () => {
      const t = await tenant('Annahme aendern');
      const zoneId = await created(t, { name: NORTH.name, postal_code: '99990' });
      const result = await withTenant(t, (tx) =>
        updateDeliveryZone(
          tx,
          { ...annahme, zone_id: zoneId, delivery_fee_cents: 0, postal_code: '99991' },
          deps,
        ),
      );
      expect(result).toEqual({ ok: false, error: 'forbidden' });
      expect(await zoneRow(t, zoneId)).toMatchObject({
        delivery_fee_cents: 250,
        postal_code: '99990',
      });
    });
  });

  describe('places of the annahme', () => {
    it('offers a new zone at once, under its name and with its postal code', async () => {
      const t = await tenant('Ort dazu');
      const zoneId = await created(t, { name: NORTH.name, postal_code: '99921' });
      const places = await withTenant(t, (tx) => listDeliveryPlaces(tx));
      expect(places).toEqual({
        places: [
          {
            place_id: zoneId,
            zone_id: zoneId,
            postal_code: '99921',
            district: NORTH.name,
            display_name: NORTH.name,
          },
        ],
        incomplete: [],
      });
    });
  });

  describe('archiveDeliveryZone', () => {
    it('removes the zone, keeps the zone of a taken order, and is idempotent', async () => {
      const t = await tenant('Zone weg');
      await seedAlwaysOpen(migrator, t);
      const tree = await seedMenuTree(migrator, t);
      const item = await seedOrderableItem(migrator, t, tree.categoryId, { priceCents: 1600 });
      const zoneId = await created(t, { name: NORTH.name, postal_code: '99941' });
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
      const outside = await withTenant(t, (tx) =>
        resolveDeliveryTerms(tx, { postal_code: '99941' }),
      );
      expect(outside).toEqual({ ok: false, error: 'outside_delivery_area' });
      const reused = await withTenant(t, (tx) =>
        createDeliveryZone(tx, { ...owner, ...NORTH, postal_code: '99941' }, deps),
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
      expect(await events(t, 'delivery_zone.archived')).toEqual([
        { type: 'delivery_zone.archived', actor: OWNER, payload: { zone_id: zoneId } },
      ]);
      const change = await withTenant(t, (tx) =>
        updateDeliveryZone(tx, { ...owner, zone_id: zoneId, delivery_fee_cents: 0 }, deps),
      );
      expect(change).toEqual({ ok: false, error: 'not_found' });
    });

    it('lets the other zone of a shared postal code cover the whole postal code after removing one', async () => {
      const t = await tenant('Geteilt weg');
      const north = await created(t, { name: NORTH.name, postal_code: '99942' });
      const south = await created(t, { name: SOUTH_NAME, postal_code: '99942' });
      await withTenant(t, (tx) => archiveDeliveryZone(tx, { ...owner, zone_id: north }, deps));
      const terms = await withTenant(t, (tx) =>
        resolveDeliveryTerms(tx, { postal_code: '99942', city_district: NORTH.name }),
      );
      expect(terms).toMatchObject({ ok: true, terms: { zone_id: south } });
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
    it('lists the zones with postal code, raster, pickup time and the notes of the zones', async () => {
      const t = await tenant('Lesen');
      const complete = await created(t, { name: NORTH.name, postal_code: '99951' });
      const incomplete = await seedDeliveryZone(migrator, t, {
        name: 'Zone ohne Mindestwert (erfunden)',
        postalCode: '99952',
        minOrderCents: null,
      });
      const noPostal = await seedDeliveryZone(migrator, t, { name: 'Altbestand (erfunden)' });
      const read = await withTenant(t, (tx) => readDeliveryZones(tx));
      expect(read.zones.map((z) => z.id).sort()).toEqual([complete, incomplete, noPostal].sort());
      expect(read.zones.find((z) => z.id === complete)).toMatchObject({ postal_code: '99951' });
      expect(read.zones.find((z) => z.id === incomplete)).toMatchObject({
        min_order_cents: null,
        delivery_fee_cents: 250,
      });
      expect(read.zones.find((z) => z.id === noPostal)).toMatchObject({ postal_code: null });
      expect(read.incomplete).toHaveLength(2);
      expect(read.incomplete).toEqual(
        expect.arrayContaining([
          { place_id: incomplete, zone_id: incomplete, problem: 'zone_incomplete' },
          { place_id: noPostal, zone_id: noPostal, problem: 'postal_code_missing' },
        ]),
      );
      expect(read.pickup_time_minutes).toBe(20);
      expect(read.delivery_raster_minutes).toEqual([15, 30, 45, 60, 75, 90, 105, 120]);
      expect(read.pickup_raster_minutes).toEqual([10, 20, 30, 40, 50, 60]);
    });

    it('leaves a zone that breaks its form out with a note instead of failing', async () => {
      const t = await tenant('Kaputt');
      const broken = await seedDeliveryZone(migrator, t, {
        name: 'x'.repeat(101),
        postalCode: '99954',
      });
      const fine = await created(t, { name: NORTH.name, postal_code: '99953' });
      const read = await withTenant(t, (tx) => readDeliveryZones(tx));
      expect(read.zones.map((z) => z.id)).toEqual([fine]);
      expect(read.incomplete).toContainEqual({ zone_id: broken, problem: 'invalid_zone' });
    });
  });

  describe('two tenants', () => {
    it('treats a zone of another tenant as unknown and changes nothing there', async () => {
      const a = await tenant('Zwei A');
      const b = await tenant('Zwei B');
      const zoneB = await created(b, { name: NORTH.name, postal_code: '99961' });

      const results = await withTenant(a, async (tx) => [
        await updateDeliveryZone(
          tx,
          { ...owner, zone_id: zoneB, delivery_fee_cents: 0, postal_code: '99962' },
          deps,
        ),
        await archiveDeliveryZone(tx, { ...owner, zone_id: zoneB }, deps),
      ]);
      expect(results).toEqual([
        { ok: false, error: 'not_found' },
        { ok: false, error: 'not_found' },
      ]);
      expect(await zoneRow(b, zoneB)).toMatchObject({
        delivery_fee_cents: 250,
        postal_code: '99961',
        archived_at: null,
      });
      expect(await events(a, 'delivery_zone.')).toEqual([]);
      expect(await events(b, 'delivery_zone.')).toHaveLength(1);
    });

    it('lets two tenants keep the same name and postal code, and each reads and resolves only its own', async () => {
      const a = await tenant('Gleicher Ort A');
      const b = await tenant('Gleicher Ort B');
      const zoneA = await created(a, { name: NORTH.name, postal_code: '99971' });
      const zoneB = await created(b, { name: NORTH.name, postal_code: '99971' });
      expect(zoneB).not.toBe(zoneA);
      const readA = await withTenant(a, (tx) => readDeliveryZones(tx));
      expect(readA.zones.map((z) => z.id)).toEqual([zoneA]);
      // Bs Zone zaehlt fuer A nicht als zweite Kandidatin derselben PLZ.
      const terms = await withTenant(a, (tx) => resolveDeliveryTerms(tx, { postal_code: '99971' }));
      expect(terms).toMatchObject({ ok: true, terms: { zone_id: zoneA } });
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
