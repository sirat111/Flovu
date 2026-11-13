import {
  closeBusinessDay,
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
  seedClosure,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedMenuTree,
  seedOpeningHours,
  seedOrderableItem,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { OrderPreviewResponseSchema, type CreateOrderInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';

// Vorbestellung (FA-05 1c, T7, T19, T20; K3-T11, K3-T12): Datum und Uhrzeit der Wanduhr des Restaurants. Einzige
// Bedingung ist der Betrieb zur Wunschzeit. Der Geschaeftstag und die Faelligkeit kommen aus der Wunschzeit.

const STAFF = 'user:0a11ce00-0000-4000-8000-000000000173';
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000174';
const POSTAL = '99921';

// Mittwoch 2026-11-04 in Europe/Berlin (UTC+1).
const WED_OPEN = new Date('2026-11-04T18:42:00.000Z'); // 19:42, offen
const WED_CLOSED = new Date('2026-11-04T14:20:00.000Z'); // 15:20, zu

const DELIVERY = {
  order_type: 'delivery',
  delivery_address: { street: 'Teststraße', house_number: '7', postal_code: POSTAL },
};

interface Fixture {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

describe('a pre-order', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: Fixture;
  let b: Fixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedFixture('A');
    b = await seedFixture('B');
    await seedClosure(migrator, a.tenantId, {
      kind: 'urlaub',
      dateFrom: '2026-11-11',
      dateTo: '2026-11-11',
    });
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function seedFixture(label: string): Promise<Fixture> {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria Vor ${label} (erfunden)` });
    // Mi 17–22, Do 17–22, Sa 17–01, Mi der Folgewoche ist Urlaub (nur A).
    for (const [weekday, openTime, closeTime] of [
      [3, '17:00', '22:00'],
      [4, '17:00', '22:00'],
      [6, '17:00', '01:00'],
    ] as const) {
      await seedOpeningHours(migrator, tenant.id, { weekday, openTime, closeTime });
    }
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 2000,
    });
    const zone = await seedDeliveryZone(migrator, tenant.id, { minOrderCents: 0 });
    await seedDeliveryZonePostalCode(migrator, tenant.id, zone, POSTAL);
    return { tenantId: tenant.id, itemId, variantId };
  }

  function input(f: Fixture, extra: object): CreateOrderInput {
    // Fremde Formen pruefen bewusst den Schema-Weg des Befehls, darum ohne Typpruefung des Testfalls.
    const raw: unknown = {
      order_type: 'pickup',
      channel: 'manual',
      actor: STAFF,
      idempotency_key: `pre-${randomUUID()}`,
      items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
      ...extra,
    };
    return raw as CreateOrderInput;
  }

  const create = (f: Fixture, extra: object, now = WED_OPEN) =>
    withTenant(f.tenantId, (tx) => createOrder(tx, input(f, extra), fixedDeps(now)));

  async function created(f: Fixture, extra: object, now = WED_OPEN): Promise<string> {
    const result = await create(f, extra, now);
    if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
    return result.order_id;
  }

  const requested = (date: string, time: string) => ({ requested_time: { date, time } });

  async function rowOf(f: Fixture, id: string) {
    const res = await runAsTenant(reader, f.tenantId, () =>
      reader.query<{
        is_preorder: boolean;
        confirmed_minutes: number | null;
        requested_time: Date;
        business_date: string;
        acknowledged: boolean;
      }>(
        `select is_preorder, confirmed_minutes, requested_time, acknowledged,
                business_date::text as business_date
           from orders where id = $1`,
        [id],
      ),
    );
    return res.rows[0];
  }

  it('marks the order, stores the time and takes its business day from the requested time', async () => {
    const id = await created(a, { ...DELIVERY, ...requested('2026-11-05', '19:00') });
    expect(await rowOf(a, id)).toMatchObject({
      is_preorder: true,
      confirmed_minutes: null,
      requested_time: new Date('2026-11-05T18:00:00.000Z'),
      business_date: '2026-11-05',
    });
  });

  it('writes only the time into the event, no person', async () => {
    const id = await created(a, {
      contact_name: 'Testperson (erfunden)',
      ...requested('2026-11-05', '19:00'),
    });
    const event = await runAsTenant(reader, a.tenantId, () =>
      reader.query<{ payload: Record<string, unknown> }>(
        `select payload from order_events where order_id = $1 and type = 'order.created'`,
        [id],
      ),
    );
    expect(event.rows[0]?.payload['requested_time']).toBe('2026-11-05T18:00:00.000Z');
    expect(event.rows[0]?.payload).not.toHaveProperty('confirmed_minutes');
    expect(JSON.stringify(event.rows[0]?.payload)).not.toContain('Testperson');
  });

  it('may lie today, the same way as any other day', async () => {
    const id = await created(a, requested('2026-11-04', '20:00'));
    expect(await rowOf(a, id)).toMatchObject({
      is_preorder: true,
      business_date: '2026-11-04',
    });
  });

  it('may lie any distance ahead', async () => {
    const id = await created(a, requested('2028-03-02', '19:00'));
    expect(await rowOf(a, id)).toMatchObject({ business_date: '2028-03-02' });
  });

  describe('while the restaurant is closed right now', () => {
    it('goes in for a time within the opening hours, an immediate order does not', async () => {
      expect(await create(a, {}, WED_CLOSED)).toEqual({ ok: false, error: 'closed' });
      expect(await create(a, { confirmed_minutes: 20 }, WED_CLOSED)).toEqual({
        ok: false,
        error: 'closed',
      });
      expect(await create(a, requested('2026-11-04', '19:00'), WED_CLOSED)).toMatchObject({
        ok: true,
      });
    });

    it('a delivery also gets its zone and fee', async () => {
      const id = await created(a, { ...DELIVERY, ...requested('2026-11-04', '19:00') }, WED_CLOSED);
      const detail = await withTenant(a.tenantId, (tx) => readOrderDetail(tx, id));
      expect(detail).toMatchObject({ ok: true, detail: { delivery: { fee_cents: 250 } } });
    });
  });

  describe('is rejected, and nothing is written,', () => {
    async function rejected(extra: object, error: string, now = WED_OPEN) {
      const key = `pre-${randomUUID()}`;
      expect(await create(a, { ...extra, idempotency_key: key }, now)).toEqual({
        ok: false,
        error,
      });
      const rows = await runAsTenant(reader, a.tenantId, () =>
        reader.query(`select 1 from orders where idempotency_key = $1`, [key]),
      );
      expect(rows.rows).toEqual([]);
    }

    it('when closed at the requested time', () =>
      rejected(requested('2026-11-05', '15:00'), 'closed'));
    it('on a day without hours', () => rejected(requested('2026-11-09', '19:00'), 'closed'));
    it('on a vacation day', () => rejected(requested('2026-11-11', '19:00'), 'closed'));
    it('for a day in the past', () =>
      rejected(requested('2026-11-03', '19:00'), 'requested_time_past'));
    it('for a time earlier today', () =>
      rejected(requested('2026-11-04', '18:00'), 'requested_time_past'));
    it('for this very minute', () =>
      rejected(requested('2026-11-04', '19:42'), 'requested_time_past'));
    it('together with a duration', () =>
      rejected({ ...requested('2026-11-05', '19:00'), confirmed_minutes: 20 }, 'invalid_input'));
  });

  describe('around midnight, where the date is the calendar day', () => {
    it('00:30 on Sunday belongs to the window of Saturday night and its business day', async () => {
      const id = await created(a, requested('2026-11-08', '00:30'));
      expect(await rowOf(a, id)).toMatchObject({
        requested_time: new Date('2026-11-07T23:30:00.000Z'),
        business_date: '2026-11-07',
      });
    });

    it('00:30 on Saturday is closed', async () => {
      expect(await create(a, requested('2026-11-07', '00:30'))).toEqual({
        ok: false,
        error: 'closed',
      });
    });
  });

  it('the same key twice is one order, one event, in spite of another time', async () => {
    const key = `pre-${randomUUID()}`;
    const first = await create(a, { idempotency_key: key, ...requested('2026-11-05', '19:00') });
    const second = await create(a, { idempotency_key: key, ...requested('2026-11-05', '20:00') });
    if (!first.ok) throw new Error('test: expected a created order');
    expect(second).toMatchObject({ ok: true, order_id: first.order_id });
    const events = await runAsTenant(reader, a.tenantId, () =>
      reader.query(`select 1 from order_events where order_id = $1`, [first.order_id]),
    );
    expect(events.rows).toHaveLength(1);
    expect(await rowOf(a, first.order_id)).toMatchObject({
      requested_time: new Date('2026-11-05T18:00:00.000Z'),
    });
  });

  it('a replay answers even after the requested time has passed', async () => {
    const key = `pre-${randomUUID()}`;
    const first = await create(a, { idempotency_key: key, ...requested('2026-11-05', '19:00') });
    if (!first.ok) throw new Error('test: expected a created order');
    const later = new Date('2026-11-06T20:00:00.000Z');
    const replay = await create(
      a,
      { idempotency_key: key, ...requested('2026-11-05', '19:00') },
      later,
    );
    expect(replay).toMatchObject({ ok: true, order_id: first.order_id });
  });

  describe('on the read paths', () => {
    it('the due time is the requested time', async () => {
      const id = await created(a, requested('2026-11-05', '19:00'));
      const due = '2026-11-05T18:00:00.000Z';
      const open = await withTenant(a.tenantId, (tx) => readTodayOrders(tx, 'open', WED_OPEN));
      expect(open.orders.find((o) => o.id === id)).toMatchObject({
        due_at: due,
        is_preorder: true,
        business_date: '2026-11-05',
      });
      const detail = await withTenant(a.tenantId, (tx) => readOrderDetail(tx, id));
      expect(detail).toMatchObject({ detail: { due_at: due, is_preorder: true } });
    });

    it('a pre-order for tomorrow is not on the day page today, but on its own day', async () => {
      const id = await created(a, requested('2026-11-05', '19:00'));
      const today = await withTenant(a.tenantId, (tx) =>
        readDayOrders(tx, WED_OPEN, { limit: 500 }),
      );
      expect(today.orders.some((o) => o.id === id)).toBe(false);
      const tomorrow = await withTenant(a.tenantId, (tx) =>
        readDayOrders(tx, new Date('2026-11-05T18:42:00.000Z'), { limit: 500 }),
      );
      expect(tomorrow.orders.some((o) => o.id === id)).toBe(true);
    });

    it('B reads nothing of it, neither over the core nor over the database role', async () => {
      const id = await created(a, requested('2026-11-05', '19:00'));
      expect(await withTenant(b.tenantId, (tx) => readOrderDetail(tx, id))).toEqual({
        ok: false,
        reason: 'not_found',
      });
      const direct = await runAsTenant(reader, b.tenantId, () =>
        reader.query(`select requested_time from orders where id = $1`, [id]),
      );
      expect(direct.rows).toEqual([]);
    });
  });

  describe('and the closing of the day', () => {
    const DAY = '2026-11-18'; // ein Mittwoch ohne andere Bestellungen

    const close = (f: Fixture, businessDate: string, now = new Date('2026-11-19T02:00:00.000Z')) =>
      withTenant(f.tenantId, (tx) =>
        closeBusinessDay(
          tx,
          {
            business_date: businessDate,
            role: 'owner',
            actor: OWNER,
            closed_by: OWNER.slice('user:'.length),
          },
          fixedDeps(now),
        ),
      );

    it('a pre-order for tomorrow does not block today (K3-T11)', async () => {
      await created(b, requested('2026-11-19', '19:00'), new Date('2026-11-18T18:00:00.000Z'));
      expect(await close(b, DAY)).toMatchObject({ ok: true, business_date: DAY });
    });

    it('an order due today blocks the day until it is ended (K3-T12)', async () => {
      const day = '2026-11-25';
      const id = await created(b, requested(day, '21:00'), new Date('2026-11-24T18:00:00.000Z'));
      // Abschliessen laesst sich ein Tag erst, wenn er begonnen hat: die Uhr steht am Abend dieses Tages.
      expect(await close(b, day, new Date('2026-11-25T19:30:00.000Z'))).toEqual({
        ok: false,
        error: 'day_not_closable',
        open_due_orders: [id],
      });
    });
  });

  describe('in the preview', () => {
    const items = (f: Fixture) => [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }];
    const previewOf = (draft: Record<string, unknown>, now = WED_OPEN) => {
      // Die Form je Bestellart bestimmt der einzelne Test.
      const raw: unknown = { order_type: 'pickup', items: items(a), ...draft };
      return withTenant(a.tenantId, (tx) =>
        previewOrder(tx, raw as Parameters<typeof previewOrder>[1], now),
      );
    };
    const WINDOW = { open: '17:00', close: '22:00' };

    it('fine: same verdict as createOrder, with the window and the due time', async () => {
      const answer = await previewOf(requested('2026-11-05', '19:00'));
      expect(answer.verdict).toEqual({ ok: true });
      expect(answer.time.requested).toEqual({
        state: 'ok',
        window: WINDOW,
        due_at: '2026-11-05T18:00:00.000Z',
        business_date: '2026-11-05',
      });
      expect(OrderPreviewResponseSchema.safeParse(answer).success).toBe(true);
    });

    it('closed at that time: says closed, names the hours, keeps the opening of now apart', async () => {
      const answer = await previewOf(requested('2026-11-05', '15:00'));
      expect(answer.verdict).toEqual({ ok: false, error: 'closed' });
      expect(answer.quote.open).toBe(false);
      expect(answer.time).toMatchObject({
        now: { open: true },
        requested: { state: 'closed', hours: [WINDOW] },
      });
      expect(OrderPreviewResponseSchema.safeParse(answer).success).toBe(true);
    });

    it('open at that time while closed now: the total and the zone stand, and now says closed', async () => {
      const answer = await previewOf(
        {
          ...{ order_type: 'delivery', delivery_address: { postal_code: POSTAL } },
          ...requested('2026-11-04', '19:00'),
        },
        WED_CLOSED,
      );
      expect(answer.verdict).toEqual({ ok: true });
      expect(answer.quote).toMatchObject({ open: true, charge: { computed_total_cents: 2250 } });
      expect(answer.time).toMatchObject({
        now: { open: false, reopens_at: '2026-11-04T16:00:00.000Z' },
        requested: { state: 'ok' },
      });
      expect(OrderPreviewResponseSchema.safeParse(answer).success).toBe(true);
    });

    it('only the day chosen: not yet judged, the total and the hours stand', async () => {
      const answer = await previewOf({ requested_time: { date: '2026-11-05', time: null } });
      expect(answer.verdict).toEqual({ ok: false, incomplete: 'requested_time_missing' });
      expect(answer.quote).toMatchObject({ open: true, charge: { computed_total_cents: 2000 } });
      expect(answer.time.requested).toEqual({ state: 'time_missing', hours: [WINDOW] });
      expect(OrderPreviewResponseSchema.safeParse(answer).success).toBe(true);
    });

    it('only the day chosen while closed now: the total stands all the same', async () => {
      const answer = await previewOf(
        { requested_time: { date: '2026-11-05', time: null } },
        WED_CLOSED,
      );
      expect(answer.verdict).toEqual({ ok: false, incomplete: 'requested_time_missing' });
      expect(answer.time.now).toMatchObject({ open: false });
    });

    it('a manual total stays beside the missing time', async () => {
      const answer = await previewOf({
        requested_time: { date: '2026-11-05', time: null },
        manual_total_cents: 1500,
      });
      expect(answer.verdict).toEqual({ ok: false, incomplete: 'requested_time_missing' });
      expect(answer.manual_total).toEqual({ total_cents: 1500, computed_total_cents: 2000 });
      expect(OrderPreviewResponseSchema.safeParse(answer).success).toBe(true);
    });

    it('in the past: the same rejection as createOrder', async () => {
      const answer = await previewOf(requested('2026-11-04', '18:00'));
      expect(answer.verdict).toEqual({ ok: false, error: 'requested_time_past' });
      expect(answer.time.requested).toEqual({
        state: 'past',
        field: 'time',
        server_time: WED_OPEN.toISOString(),
      });
      expect(OrderPreviewResponseSchema.safeParse(answer).success).toBe(true);
    });

    it('a day without hours: rest day or vacation by name', async () => {
      const rest = await previewOf(requested('2026-11-09', '19:00'));
      expect(rest.verdict).toEqual({ ok: false, error: 'closed' });
      expect(rest.time.requested).toEqual({ state: 'rest_day', reason: 'ruhetag' });
      const vacation = await previewOf({ requested_time: { date: '2026-11-11', time: null } });
      expect(vacation.time.requested).toEqual({ state: 'rest_day', reason: 'urlaub' });
    });
  });
});
