import {
  createOrder,
  previewOrder,
  readDayOrders,
  readOrderDetail,
  readTodayOrders,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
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
import { OrderPreviewResponseSchema, type CreateOrderInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Die zugesagte Dauer beim Anlegen (FA-05 Schritt 5): Auswahl aus dem Raster der Bestellart, nie Freitext.
// Die Faelligkeit rechnet der Kern und liefert sie auf allen Lesewegen. Das Ereignis traegt nur Minuten.

const STAFF = 'user:0a11ce00-0000-4000-8000-000000000073';
const POSTAL = '99911';
const DUE_IN_45 = '2026-10-06T10:45:00.000Z';

interface Fixture {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

describe('createOrder with a chosen duration', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: Fixture;
  let b: Fixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedFixture('A', 30);
    b = await seedFixture('B', 40);
    // B stellt das Raster um (FA-05-T17): Lieferung 20er bis 90, Abholung 5er bis 15.
    await runAsTenant(migrator, b.tenantId, () =>
      migrator.query(
        `update tenants set delivery_time_step_minutes = 20, delivery_time_max_minutes = 90,
                            pickup_time_step_minutes = 5, pickup_time_max_minutes = 15
          where id = $1`,
        [b.tenantId],
      ),
    );
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function seedFixture(label: string, zoneMinutes: number): Promise<Fixture> {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria Zeit ${label} (erfunden)` });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 2000,
    });
    const zone = await seedDeliveryZone(migrator, tenant.id, {
      deliveryTimeMinutes: zoneMinutes,
      minOrderCents: 0,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, zone, { postalCode: POSTAL });
    return { tenantId: tenant.id, itemId, variantId };
  }

  function input(f: Fixture, extra: object = {}): CreateOrderInput {
    // Fremde Formen pruefen bewusst den Schema-Weg des Befehls, darum ohne Typpruefung des Testfalls.
    const raw: unknown = {
      order_type: 'pickup',
      channel: 'manual',
      actor: STAFF,
      idempotency_key: `time-${randomUUID()}`,
      items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
      ...extra,
    };
    return raw as CreateOrderInput;
  }

  const create = (f: Fixture, extra: object = {}, now = TUESDAY_NOON_BERLIN) =>
    withTenant(f.tenantId, (tx) => createOrder(tx, input(f, extra), fixedDeps(now)));

  async function created(f: Fixture, extra: object = {}): Promise<string> {
    const result = await create(f, extra);
    if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
    return result.order_id;
  }

  const DELIVERY = {
    order_type: 'delivery',
    delivery_address: { street: 'Teststraße', house_number: '7', postal_code: POSTAL },
  };

  it('stores the duration and writes only minutes into the event', async () => {
    const id = await created(a, { ...DELIVERY, confirmed_minutes: 45 });
    const row = await runAsTenant(reader, a.tenantId, () =>
      reader.query<{ confirmed_minutes: number; is_preorder: boolean }>(
        `select confirmed_minutes, is_preorder from orders where id = $1`,
        [id],
      ),
    );
    expect(row.rows[0]).toEqual({ confirmed_minutes: 45, is_preorder: false });
    const event = await runAsTenant(reader, a.tenantId, () =>
      reader.query<{ payload: Record<string, unknown> }>(
        `select payload from order_events where order_id = $1 and type = 'order.created'`,
        [id],
      ),
    );
    expect(event.rows[0]?.payload['confirmed_minutes']).toBe(45);
    expect(event.rows[0]?.payload).not.toHaveProperty('requested_time');
  });

  it('leaves out the event field when no time was chosen', async () => {
    const id = await created(a);
    const event = await runAsTenant(reader, a.tenantId, () =>
      reader.query<{ payload: Record<string, unknown> }>(
        `select payload from order_events where order_id = $1 and type = 'order.created'`,
        [id],
      ),
    );
    expect(event.rows[0]?.payload).not.toHaveProperty('confirmed_minutes');
  });

  it.each([
    ['a value between the steps', { ...DELIVERY, confirmed_minutes: 37 }],
    ['a value over the limit', { ...DELIVERY, confirmed_minutes: 135 }],
    ['the pickup raster on a delivery', { ...DELIVERY, confirmed_minutes: 20 }],
    ['the delivery raster on a pickup', { confirmed_minutes: 15 }],
    ['the delivery raster on a takeaway', { order_type: 'takeaway', confirmed_minutes: 15 }],
  ])('rejects %s and writes nothing', async (_label, extra) => {
    const key = `time-${randomUUID()}`;
    expect(await create(a, { ...extra, idempotency_key: key })).toEqual({
      ok: false,
      error: 'invalid_input',
    });
    const rows = await runAsTenant(reader, a.tenantId, () =>
      reader.query(`select 1 from orders where idempotency_key = $1`, [key]),
    );
    expect(rows.rows).toEqual([]);
  });

  it('accepts the pickup raster for pickup and takeaway', async () => {
    expect(await create(a, { confirmed_minutes: 20 })).toMatchObject({ ok: true });
    expect(await create(a, { order_type: 'takeaway', confirmed_minutes: 60 })).toMatchObject({
      ok: true,
    });
  });

  it('checks against the raster of its own restaurant', async () => {
    expect(await create(b, { ...DELIVERY, confirmed_minutes: 40 })).toMatchObject({ ok: true });
    expect(await create(b, { ...DELIVERY, confirmed_minutes: 45 })).toEqual({
      ok: false,
      error: 'invalid_input',
    });
    expect(await create(a, { ...DELIVERY, confirmed_minutes: 40 })).toEqual({
      ok: false,
      error: 'invalid_input',
    });
  });

  it('behaves the same for every channel', async () => {
    const voice = await withTenant(a.tenantId, (tx) =>
      createOrder(
        tx,
        input(a, { channel: 'voice', actor: 'voice', confirmed_minutes: 37 }),
        fixedDeps(TUESDAY_NOON_BERLIN),
      ),
    );
    expect(voice).toEqual({ ok: false, error: 'invalid_input' });
  });

  it('the same key twice is one order, one event and the first time', async () => {
    const key = `time-${randomUUID()}`;
    const first = await create(a, { idempotency_key: key, confirmed_minutes: 20 });
    const second = await create(a, { idempotency_key: key, confirmed_minutes: 40 });
    if (!first.ok) throw new Error('test: expected a created order');
    expect(second).toMatchObject({ ok: true, order_id: first.order_id });
    const rows = await runAsTenant(reader, a.tenantId, () =>
      reader.query<{ confirmed_minutes: number; events: string }>(
        `select o.confirmed_minutes,
                (select count(*) from order_events e where e.order_id = o.id)::text as events
           from orders o where o.id = $1`,
        [first.order_id],
      ),
    );
    expect(rows.rows[0]).toEqual({ confirmed_minutes: 20, events: '1' });
  });

  describe('the read paths deliver the due time of the server', () => {
    it('in the open list, in the detail and on the day page', async () => {
      const id = await created(a, { confirmed_minutes: 40 });
      const due = '2026-10-06T10:40:00.000Z';

      const open = await withTenant(a.tenantId, (tx) =>
        readTodayOrders(tx, 'open', TUESDAY_NOON_BERLIN),
      );
      expect(open.orders.find((o) => o.id === id)).toMatchObject({ due_at: due });

      const detail = await withTenant(a.tenantId, (tx) => readOrderDetail(tx, id));
      expect(detail).toMatchObject({ ok: true, detail: { due_at: due, confirmed_minutes: 40 } });

      const day = await withTenant(a.tenantId, (tx) =>
        readDayOrders(tx, TUESDAY_NOON_BERLIN, { limit: 500 }),
      );
      expect(day.orders.find((o) => o.id === id)).toMatchObject({ due_at: due });
    });

    it('without a time the due time is null everywhere', async () => {
      const id = await created(a);
      const open = await withTenant(a.tenantId, (tx) =>
        readTodayOrders(tx, 'open', TUESDAY_NOON_BERLIN),
      );
      expect(open.orders.find((o) => o.id === id)).toMatchObject({ due_at: null });
      const detail = await withTenant(a.tenantId, (tx) => readOrderDetail(tx, id));
      expect(detail).toMatchObject({ detail: { due_at: null, confirmed_minutes: null } });
    });

    it('the open list names the clock of the server and the highlight window', async () => {
      await runAsTenant(migrator, b.tenantId, () =>
        migrator.query(`update tenants set preorder_highlight_minutes = 45 where id = $1`, [
          b.tenantId,
        ]),
      );
      const listA = await withTenant(a.tenantId, (tx) =>
        readTodayOrders(tx, 'open', TUESDAY_NOON_BERLIN),
      );
      const listB = await withTenant(b.tenantId, (tx) =>
        readTodayOrders(tx, 'open', TUESDAY_NOON_BERLIN),
      );
      expect(listA).toMatchObject({
        server_time: TUESDAY_NOON_BERLIN.toISOString(),
        preorder_highlight_minutes: 30,
      });
      expect(listB).toMatchObject({ preorder_highlight_minutes: 45 });
    });

    it('B never reads the time of an order of A', async () => {
      const id = await created(a, { confirmed_minutes: 20 });
      const foreign = await withTenant(b.tenantId, (tx) => readOrderDetail(tx, id));
      expect(foreign).toEqual({ ok: false, reason: 'not_found' });
      const list = await withTenant(b.tenantId, (tx) =>
        readTodayOrders(tx, 'open', TUESDAY_NOON_BERLIN),
      );
      expect(list.orders.some((o) => o.id === id)).toBe(false);
      const direct = await runAsTenant(reader, b.tenantId, () =>
        reader.query(`select confirmed_minutes from orders where id = $1`, [id]),
      );
      expect(direct.rows).toEqual([]);
    });

    it('an order created at noon with 45 minutes is due at 12:45', async () => {
      const id = await created(a, { ...DELIVERY, confirmed_minutes: 45 });
      const detail = await withTenant(a.tenantId, (tx) => readOrderDetail(tx, id));
      expect(detail).toMatchObject({ detail: { due_at: DUE_IN_45 } });
    });
  });

  describe('the preview offers the raster and the value to preselect', () => {
    const items = (f: Fixture) => [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }];
    const previewOf = (f: Fixture, draft: Record<string, unknown>) => {
      // Die Form je Bestellart bestimmt der einzelne Test.
      const raw: unknown = { order_type: 'pickup', items: items(f), ...draft };
      return withTenant(f.tenantId, (tx) =>
        previewOrder(tx, raw as Parameters<typeof previewOrder>[1], TUESDAY_NOON_BERLIN),
      );
    };

    it('a known zone preselects its value on the delivery raster', async () => {
      const answer = await previewOf(a, {
        order_type: 'delivery',
        delivery_address: { postal_code: POSTAL },
      });
      expect(answer.time).toEqual({
        now: { open: true },
        raster_minutes: [15, 30, 45, 60, 75, 90, 105, 120],
        preselected_minutes: 30,
        requested: null,
      });
      expect(OrderPreviewResponseSchema.safeParse(answer).success).toBe(true);
    });

    it('offers the raster of the restaurant', async () => {
      const answer = await previewOf(b, {
        order_type: 'delivery',
        delivery_address: { postal_code: POSTAL },
      });
      expect(answer.time).toMatchObject({
        raster_minutes: [20, 40, 60, 80],
        preselected_minutes: 40,
      });
    });

    it('a zone value off the raster is not preselected: nothing is rounded', async () => {
      const answer = await previewOf(b, {
        order_type: 'delivery',
        delivery_address: { postal_code: POSTAL },
      });
      expect(answer.time.raster_minutes).toContain(answer.time.preselected_minutes);
      await runAsTenant(migrator, b.tenantId, () =>
        migrator.query(`update delivery_zones set delivery_time_minutes = 45`),
      );
      const offRaster = await previewOf(b, {
        order_type: 'delivery',
        delivery_address: { postal_code: POSTAL },
      });
      expect(offRaster.time.preselected_minutes).toBeNull();
      await runAsTenant(migrator, b.tenantId, () =>
        migrator.query(`update delivery_zones set delivery_time_minutes = 40`),
      );
    });

    it('without a place there is no value yet, the raster stands', async () => {
      const answer = await previewOf(a, { order_type: 'delivery' });
      expect(answer.time).toMatchObject({
        raster_minutes: [15, 30, 45, 60, 75, 90, 105, 120],
        preselected_minutes: null,
      });
    });

    it('pickup and takeaway offer the pickup raster and preselect the value of the restaurant', async () => {
      for (const orderType of ['pickup', 'takeaway']) {
        const answer = await previewOf(a, { order_type: orderType });
        expect(answer.time).toMatchObject({
          raster_minutes: [10, 20, 30, 40, 50, 60],
          preselected_minutes: 20,
        });
      }
    });

    it('follows the pickup value of the restaurant', async () => {
      const c = await seedFixture('C', 30);
      await runAsTenant(migrator, c.tenantId, () =>
        migrator.query(`update tenants set pickup_time_minutes = 30 where id = $1`, [c.tenantId]),
      );
      const answer = await previewOf(c, { order_type: 'pickup' });
      expect(answer.time.preselected_minutes).toBe(30);
    });

    it('a pickup value off the raster is not preselected: nothing is rounded', async () => {
      // B: Abholung 5er bis 15, der Standardwert 20 liegt darueber.
      const answer = await previewOf(b, { order_type: 'pickup' });
      expect(answer.time).toMatchObject({
        raster_minutes: [5, 10, 15],
        preselected_minutes: null,
      });
    });
  });
});
