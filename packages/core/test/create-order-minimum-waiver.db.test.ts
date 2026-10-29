import { createOrder } from '@fluvo/core';
import type { CreateOrderInput, CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  orderTableCounts,
  POSTAL,
  seedQuoteFixture,
  type QuoteFixture,
} from './helpers/quote-fixture.js';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';

// FA-05-T6: Die Annahme legt eine Lieferung unter dem Mindestbestellwert von Hand an. Es braucht keine
// Begruendung, nur den Protokolleintrag: genau ein `order.created` mit Person (Akteur), Uhrzeit
// (`occurred_at`, ADR 0020: vergibt die DB) und Bestellung (`order_id`), dazu in der Payload
// `minimum_order_waived` und der Mindestbestellwert der Zone. Die KI darf das nie (FA-01 9a).
// Ereignisse werden mit der Laufzeitrolle `fluvo_app` nachgelesen, damit RLS greift; die Zone von B
// hat einen anderen Mindestbestellwert (2000 statt 1500), damit der Wert je Tenant erkennbar ist.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000001';
const DEVICE = 'device:0de71ce0-0000-4000-8000-000000000001';
const CONTACT_NAME = 'Erika Beispiel (erfunden)';
const CONTACT_PHONE = '+49 30 23125 001';
const STREET = 'Erfundene Gasse';

interface EventRow {
  readonly type: string;
  readonly order_id: string;
  readonly actor: string;
  readonly payload: Record<string, unknown>;
  readonly occurred_at: Date;
}

describe('createOrder — the reception waives the minimum order value of a delivery', () => {
  let migrator: DbClient;
  let app: DbClient;
  let a: QuoteFixture;
  let b: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    a = await seedQuoteFixture(migrator, 'Ausnahme A');
    b = await seedQuoteFixture(migrator, 'Ausnahme B');
    await runAsTenant(migrator, b.tenantId, () =>
      migrator.query(`update delivery_zones set min_order_cents = 2000 where id = $1`, [
        b.zoneCentre,
      ]),
    );
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  // Eine kleine Pizza (795 Cent) liegt unter dem Mindestbestellwert der Zone Mitte (1500 Cent).
  function smallDelivery(
    f: QuoteFixture,
    extra: Partial<Pick<CreateOrderInput, 'actor' | 'channel'>> & {
      readonly waive_minimum_order?: true;
      readonly idempotency_key?: string;
      readonly quantity?: number;
    } = {},
  ): CreateOrderInput {
    return {
      order_type: 'delivery',
      channel: extra.channel ?? 'manual',
      actor: extra.actor ?? STAFF,
      idempotency_key: extra.idempotency_key ?? `waiver-${randomUUID()}`,
      items: [
        { item_id: f.small.itemId, variant_id: f.small.variantId, quantity: extra.quantity ?? 1 },
      ],
      contact_name: CONTACT_NAME,
      contact_phone: CONTACT_PHONE,
      delivery_address: { street: STREET, house_number: '1', postal_code: POSTAL.centre },
      ...(extra.waive_minimum_order === undefined ? {} : { waive_minimum_order: true }),
    };
  }

  function create(f: QuoteFixture, input: CreateOrderInput): Promise<CreateOrderResult> {
    return withTenant<CreateOrderResult>(f.tenantId, (tx) => createOrder(tx, input, deps));
  }

  async function eventsOf(f: QuoteFixture, orderId: string): Promise<readonly EventRow[]> {
    return runAsTenant(app, f.tenantId, async () => {
      const res = await app.query<EventRow>(
        `select type, order_id, actor, payload, occurred_at from order_events
          where order_id = $1 order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  async function nextOrderNumber(f: QuoteFixture): Promise<number | null> {
    return runAsTenant(migrator, f.tenantId, async () => {
      const res = await migrator.query<{ next: string }>(
        `select next_order_number::text as next from order_counters`,
      );
      const next = res.rows[0]?.next;
      return next === undefined ? null : Number(next);
    });
  }

  async function dbNow(): Promise<Date> {
    const res = await migrator.query<{ now: Date }>(`select clock_timestamp() as now`);
    const now = res.rows[0]?.now;
    if (now === undefined) throw new Error('dbNow: keine Zeile');
    return now;
  }

  it('FA-05-T6: writes exactly one order.created carrying the waiver, the person and the zone minimum', async () => {
    const before = await dbNow();
    const result = await create(a, smallDelivery(a, { waive_minimum_order: true }));
    const after = await dbNow();
    expect(result).toMatchObject({ ok: true, status: 'received' });
    if (!result.ok) return;

    const events = await eventsOf(a, result.order_id);
    expect(events).toHaveLength(1);
    const [event] = events;
    expect(event?.type).toBe('order.created');
    expect(event?.order_id).toBe(result.order_id);
    expect(event?.actor).toBe(STAFF);
    expect(event?.payload).toMatchObject({
      minimum_order_waived: true,
      min_order_cents: 1500,
      subtotal_cents: 795,
      total_cents: 1045,
    });
    // Die Uhrzeit des Eintrags ist die Schreibzeit der DB (ADR 0020).
    expect(event?.occurred_at.getTime()).toBeGreaterThanOrEqual(before.getTime());
    expect(event?.occurred_at.getTime()).toBeLessThanOrEqual(after.getTime());

    const serialized = JSON.stringify(event?.payload);
    for (const personal of [CONTACT_NAME, CONTACT_PHONE, STREET, POSTAL.centre]) {
      expect(serialized).not.toContain(personal);
    }
  });

  it('records the waiver as not applied when the minimum is reached anyway', async () => {
    const result = await create(a, smallDelivery(a, { waive_minimum_order: true, quantity: 2 }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [event] = await eventsOf(a, result.order_id);
    expect(event?.payload).toMatchObject({ minimum_order_waived: false });
    expect(event?.payload).not.toHaveProperty('min_order_cents');
  });

  it('records minimum_order_waived = false on every ordinary order', async () => {
    const result = await create(a, smallDelivery(a, { quantity: 2 }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [event] = await eventsOf(a, result.order_id);
    expect(event?.payload).toMatchObject({ minimum_order_waived: false });
    expect(event?.payload).not.toHaveProperty('min_order_cents');
  });

  it('without the waiver rejects below_minimum_order, writes nothing and draws no order number', async () => {
    await create(a, smallDelivery(a, { quantity: 2 }));
    const counts = await orderTableCounts(migrator, a.tenantId);
    const next = await nextOrderNumber(a);

    expect(await create(a, smallDelivery(a))).toEqual({ ok: false, error: 'below_minimum_order' });

    expect(await orderTableCounts(migrator, a.tenantId)).toEqual(counts);
    expect(await nextOrderNumber(a)).toBe(next);
  });

  it.each([
    ['voice', 'voice', 'voice'],
    ['system', 'system', 'manual'],
    ['a device', DEVICE, 'manual'],
    ['an actor outside the actor format', 'robot:x', 'manual'],
  ] as const)(
    'rejects the waiver by %s with invalid_input and writes nothing',
    async (_l, actor, channel) => {
      const counts = await orderTableCounts(migrator, a.tenantId);
      const result = await create(
        a,
        smallDelivery(a, { actor, channel, waive_minimum_order: true }),
      );
      expect(result).toEqual({ ok: false, error: 'invalid_input' });
      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(counts);
    },
  );

  it('a replay with the same key but without the waiver returns the existing order and no second event', async () => {
    const key = `waiver-replay-${randomUUID()}`;
    const first = await create(
      a,
      smallDelivery(a, { idempotency_key: key, waive_minimum_order: true }),
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const counts = await orderTableCounts(migrator, a.tenantId);

    const replay = await create(a, smallDelivery(a, { idempotency_key: key }));

    expect(replay).toEqual(first);
    expect(await orderTableCounts(migrator, a.tenantId)).toEqual(counts);
    expect(await eventsOf(a, first.order_id)).toHaveLength(1);
  });

  it('a replay with the same key and the waiver returns the existing ordinary order unchanged', async () => {
    const key = `waiver-replay-${randomUUID()}`;
    const first = await create(a, smallDelivery(a, { idempotency_key: key, quantity: 2 }));
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const replay = await create(
      a,
      smallDelivery(a, { idempotency_key: key, waive_minimum_order: true }),
    );

    expect(replay).toEqual(first);
    const events = await eventsOf(a, first.order_id);
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({ minimum_order_waived: false });
  });

  it('two tenants: the waiver at A uses the zone of A and stays invisible to B', async () => {
    const atA = await create(a, smallDelivery(a, { waive_minimum_order: true }));
    expect(atA.ok).toBe(true);
    if (!atA.ok) return;
    const bBefore = await orderTableCounts(migrator, b.tenantId);

    // B sieht weder die Bestellung noch ihr Ereignis.
    expect(await eventsOf(b, atA.order_id)).toEqual([]);
    const zoneAtA = await runAsTenant(app, a.tenantId, async () => {
      const res = await app.query<{ delivery_zone_id: string }>(
        `select delivery_zone_id from orders where id = $1`,
        [atA.order_id],
      );
      return res.rows[0]?.delivery_zone_id;
    });
    expect(zoneAtA).toBe(a.zoneCentre);

    // Ohne Ausnahme gilt bei B weiter der eigene Mindestbestellwert.
    expect(await create(b, smallDelivery(b))).toEqual({ ok: false, error: 'below_minimum_order' });
    expect(await orderTableCounts(migrator, b.tenantId)).toEqual(bBefore);

    const atB = await create(b, smallDelivery(b, { waive_minimum_order: true }));
    expect(atB.ok).toBe(true);
    if (!atB.ok) return;
    expect(await eventsOf(a, atB.order_id)).toEqual([]);
    expect((await eventsOf(b, atB.order_id))[0]?.payload).toMatchObject({
      minimum_order_waived: true,
      min_order_cents: 2000,
    });
    expect((await eventsOf(a, atA.order_id))[0]?.payload).toMatchObject({
      minimum_order_waived: true,
      min_order_cents: 1500,
    });
  });
});
