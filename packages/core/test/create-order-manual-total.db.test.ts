import { createOrder } from '@fluvo/core';
import type { Cents, CreateOrderInput, CreateOrderResult } from '@fluvo/schemas';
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

// Gesamtpreis von Hand (Q62, ADR 0046): Die Annahme legt eine Bestellung mit einem gesetzten
// Gesamtpreis an. `orders.total_cents` und `order_revisions.total_cents` tragen den zahlbaren Betrag,
// `manual_total_cents` den gesetzten; Warenwert und Liefergebuehr bleiben berechnet und eingefroren.
// `order.created` haelt Person (Akteur), Uhrzeit (`occurred_at`), zahlbaren und berechneten Betrag
// fest — ohne Rolle, ohne Personendaten. Die KI, das System und ein Geraet duerfen den Preis nie
// setzen ([FEST 11]). Nachgelesen wird mit der Laufzeitrolle `fluvo_app`, damit RLS greift.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000077';
const DEVICE = 'device:0de71ce0-0000-4000-8000-000000000077';
const CONTACT_NAME = 'Erika Beispiel (erfunden)';
const CONTACT_PHONE = '+49 30 23125 077';
const STREET = 'Erfundene Gasse';

interface OrderRow {
  readonly subtotal_cents: number;
  readonly total_cents: number;
  readonly delivery_fee_cents: number | null;
  readonly manual_total_cents: number | null;
}

interface EventRow {
  readonly type: string;
  readonly actor: string;
  readonly payload: Record<string, unknown>;
  readonly occurred_at: Date;
}

describe('createOrder — the reception sets the total of an order by hand', () => {
  let migrator: DbClient;
  let app: DbClient;
  let a: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    a = await seedQuoteFixture(migrator, 'Preis von Hand');
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  interface Extra {
    readonly actor?: CreateOrderInput['actor'];
    readonly channel?: CreateOrderInput['channel'];
    readonly idempotency_key?: string;
    readonly quantity?: number;
    readonly manual_total_cents?: Cents;
  }

  function manualField(extra: Extra): { readonly manual_total_cents?: Cents } {
    return extra.manual_total_cents === undefined
      ? {}
      : { manual_total_cents: extra.manual_total_cents };
  }

  // Eine Pizza zu 1200 Cent.
  function pickup(extra: Extra = {}): CreateOrderInput {
    return {
      order_type: 'pickup',
      channel: extra.channel ?? 'manual',
      actor: extra.actor ?? STAFF,
      idempotency_key: extra.idempotency_key ?? `manual-total-${randomUUID()}`,
      items: [
        { item_id: a.pizza.itemId, variant_id: a.pizza.variantId, quantity: extra.quantity ?? 1 },
      ],
      ...manualField(extra),
    };
  }

  // Eine Limonade zu 250 Cent.
  function takeaway(extra: Extra = {}): CreateOrderInput {
    return {
      order_type: 'takeaway',
      channel: extra.channel ?? 'manual',
      actor: extra.actor ?? STAFF,
      idempotency_key: extra.idempotency_key ?? `manual-total-${randomUUID()}`,
      items: [{ item_id: a.drink.itemId, variant_id: a.drink.variantId, quantity: 1 }],
      ...manualField(extra),
    };
  }

  // Standard: zwei Pizzen (2400 Cent) in die Zone Mitte (Gebuehr 250, Mindestwert 1500) → 2650.
  function delivery(
    extra: Extra & { readonly small?: true; readonly waive_minimum_order?: true } = {},
  ): CreateOrderInput {
    const item = extra.small === true ? a.small : a.pizza;
    return {
      order_type: 'delivery',
      channel: extra.channel ?? 'manual',
      actor: extra.actor ?? STAFF,
      idempotency_key: extra.idempotency_key ?? `manual-total-${randomUUID()}`,
      items: [
        {
          item_id: item.itemId,
          variant_id: item.variantId,
          quantity: extra.quantity ?? (extra.small === true ? 1 : 2),
        },
      ],
      contact_name: CONTACT_NAME,
      contact_phone: CONTACT_PHONE,
      delivery_address: { street: STREET, house_number: '1', postal_code: POSTAL.centre },
      ...manualField(extra),
      ...(extra.waive_minimum_order === undefined ? {} : { waive_minimum_order: true }),
    };
  }

  function create(input: CreateOrderInput): Promise<CreateOrderResult> {
    return withTenant<CreateOrderResult>(a.tenantId, (tx) => createOrder(tx, input, deps));
  }

  async function createOk(input: CreateOrderInput): Promise<string> {
    const result = await create(input);
    if (!result.ok) throw new Error(`createOrder lehnte ab: ${result.error}`);
    return result.order_id;
  }

  async function orderRow(orderId: string): Promise<OrderRow | undefined> {
    return runAsTenant(app, a.tenantId, async () => {
      const res = await app.query<OrderRow>(
        `select subtotal_cents::int as subtotal_cents, total_cents::int as total_cents,
                delivery_fee_cents::int as delivery_fee_cents,
                manual_total_cents::int as manual_total_cents
           from orders where id = $1`,
        [orderId],
      );
      return res.rows[0];
    });
  }

  async function revisionRows(
    orderId: string,
  ): Promise<ReadonlyArray<OrderRow & { readonly revision: number }>> {
    return runAsTenant(app, a.tenantId, async () => {
      const res = await app.query<OrderRow & { revision: number }>(
        `select revision, subtotal_cents::int as subtotal_cents, total_cents::int as total_cents,
                delivery_fee_cents::int as delivery_fee_cents,
                manual_total_cents::int as manual_total_cents
           from order_revisions where order_id = $1 order by revision`,
        [orderId],
      );
      return res.rows;
    });
  }

  async function eventsOf(orderId: string): Promise<readonly EventRow[]> {
    return runAsTenant(app, a.tenantId, async () => {
      const res = await app.query<EventRow>(
        `select type, actor, payload, occurred_at from order_events
          where order_id = $1 order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  async function nextOrderNumber(): Promise<number | null> {
    return runAsTenant(migrator, a.tenantId, async () => {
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

  it('a lower set total on a pickup: payable total in the head and in revision 1, computed in the event', async () => {
    const before = await dbNow();
    const orderId = await createOk(pickup({ manual_total_cents: 1000 }));
    const after = await dbNow();

    expect(await orderRow(orderId)).toEqual({
      subtotal_cents: 1200,
      total_cents: 1000,
      delivery_fee_cents: null,
      manual_total_cents: 1000,
    });
    expect(await revisionRows(orderId)).toEqual([
      {
        revision: 1,
        subtotal_cents: 1200,
        total_cents: 1000,
        delivery_fee_cents: null,
        manual_total_cents: 1000,
      },
    ]);

    const events = await eventsOf(orderId);
    expect(events).toHaveLength(1);
    const [event] = events;
    expect(event?.type).toBe('order.created');
    expect(event?.actor).toBe(STAFF);
    expect(event?.payload).toMatchObject({
      subtotal_cents: 1200,
      total_cents: 1000,
      manual_total: true,
      computed_total_cents: 1200,
    });
    // Die Person steht nur als Akteur-ID in der Ereigniszeile, nie mit Rolle in der Payload.
    expect(event?.payload).not.toHaveProperty('role');
    expect(event?.payload).not.toHaveProperty('manual_total_cents');
    expect(event?.occurred_at.getTime()).toBeGreaterThanOrEqual(before.getTime());
    expect(event?.occurred_at.getTime()).toBeLessThanOrEqual(after.getTime());
  });

  it('a higher set total on a takeaway is stored as payable', async () => {
    const orderId = await createOk(takeaway({ manual_total_cents: 300 }));
    expect(await orderRow(orderId)).toEqual({
      subtotal_cents: 250,
      total_cents: 300,
      delivery_fee_cents: null,
      manual_total_cents: 300,
    });
    expect((await eventsOf(orderId))[0]?.payload).toMatchObject({
      total_cents: 300,
      manual_total: true,
      computed_total_cents: 250,
    });
  });

  it('a delivery: the fee stays frozen, the set total includes it', async () => {
    const orderId = await createOk(delivery({ manual_total_cents: 2000 }));

    expect(await orderRow(orderId)).toEqual({
      subtotal_cents: 2400,
      total_cents: 2000,
      delivery_fee_cents: 250,
      manual_total_cents: 2000,
    });
    expect(await revisionRows(orderId)).toEqual([
      {
        revision: 1,
        subtotal_cents: 2400,
        total_cents: 2000,
        delivery_fee_cents: 250,
        manual_total_cents: 2000,
      },
    ]);
    const [event] = await eventsOf(orderId);
    expect(event?.payload).toMatchObject({
      subtotal_cents: 2400,
      total_cents: 2000,
      manual_total: true,
      computed_total_cents: 2650,
      minimum_order_waived: false,
    });
    const serialized = JSON.stringify(event?.payload);
    for (const personal of [CONTACT_NAME, CONTACT_PHONE, STREET, POSTAL.centre]) {
      expect(serialized).not.toContain(personal);
    }
  });

  it('0 cents on a delivery — below the fee — is allowed', async () => {
    const orderId = await createOk(delivery({ manual_total_cents: 0 }));
    expect(await orderRow(orderId)).toEqual({
      subtotal_cents: 2400,
      total_cents: 0,
      delivery_fee_cents: 250,
      manual_total_cents: 0,
    });
    expect((await eventsOf(orderId))[0]?.payload).toMatchObject({
      total_cents: 0,
      manual_total: true,
      computed_total_cents: 2650,
    });
  });

  it('a set total equal to the computed total is no exception and stores no manual total', async () => {
    const orderId = await createOk(delivery({ manual_total_cents: 2650 }));
    expect(await orderRow(orderId)).toEqual({
      subtotal_cents: 2400,
      total_cents: 2650,
      delivery_fee_cents: 250,
      manual_total_cents: null,
    });
    expect((await revisionRows(orderId))[0]?.manual_total_cents).toBeNull();
    const payload = (await eventsOf(orderId))[0]?.payload;
    expect(payload).toMatchObject({ total_cents: 2650, manual_total: false });
    expect(payload).not.toHaveProperty('computed_total_cents');
  });

  it('an ordinary order records manual_total = false and no manual total', async () => {
    const orderId = await createOk(pickup());
    expect(await orderRow(orderId)).toEqual({
      subtotal_cents: 1200,
      total_cents: 1200,
      delivery_fee_cents: null,
      manual_total_cents: null,
    });
    const payload = (await eventsOf(orderId))[0]?.payload;
    expect(payload).toMatchObject({ total_cents: 1200, manual_total: false });
    expect(payload).not.toHaveProperty('computed_total_cents');
  });

  it.each([
    ['just over the order limit', 1_000_001],
    ['the largest safe integer', Number.MAX_SAFE_INTEGER],
  ] as const)(
    'a set total %s is manual_total_exceeds_limit, writes nothing and draws no number',
    async (_l, amount) => {
      await createOk(pickup());
      const counts = await orderTableCounts(migrator, a.tenantId);
      const next = await nextOrderNumber();

      expect(await create(pickup({ manual_total_cents: amount }))).toEqual({
        ok: false,
        error: 'manual_total_exceeds_limit',
      });

      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(counts);
      expect(await nextOrderNumber()).toBe(next);
    },
  );

  it('a set total above the minimum does not lift below_minimum_order; nothing is written', async () => {
    await createOk(pickup());
    const counts = await orderTableCounts(migrator, a.tenantId);
    const next = await nextOrderNumber();

    expect(await create(delivery({ small: true, manual_total_cents: 2000 }))).toEqual({
      ok: false,
      error: 'below_minimum_order',
    });

    expect(await orderTableCounts(migrator, a.tenantId)).toEqual(counts);
    expect(await nextOrderNumber()).toBe(next);
  });

  it('a set total below the minimum does not trigger below_minimum_order', async () => {
    const orderId = await createOk(delivery({ manual_total_cents: 500 }));
    expect(await orderRow(orderId)).toMatchObject({ total_cents: 500, manual_total_cents: 500 });
    expect((await eventsOf(orderId))[0]?.payload).toMatchObject({
      manual_total: true,
      computed_total_cents: 2650,
      minimum_order_waived: false,
    });
  });

  it('together with the minimum waiver both exceptions are recorded in one order.created', async () => {
    const orderId = await createOk(
      delivery({ small: true, waive_minimum_order: true, manual_total_cents: 500 }),
    );
    expect(await orderRow(orderId)).toEqual({
      subtotal_cents: 795,
      total_cents: 500,
      delivery_fee_cents: 250,
      manual_total_cents: 500,
    });
    const events = await eventsOf(orderId);
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({
      subtotal_cents: 795,
      total_cents: 500,
      minimum_order_waived: true,
      min_order_cents: 1500,
      manual_total: true,
      computed_total_cents: 1045,
    });
  });

  const FORBIDDEN_ACTORS = [
    ['voice', 'voice', 'voice'],
    ['system', 'system', 'manual'],
    ['a device', DEVICE, 'manual'],
    ['an actor outside the actor format', 'robot:x', 'manual'],
  ] as const;

  it.each(FORBIDDEN_ACTORS)(
    'rejects a set total on a pickup by %s with invalid_input and writes nothing',
    async (_l, actor, channel) => {
      await createOk(pickup());
      const counts = await orderTableCounts(migrator, a.tenantId);
      const next = await nextOrderNumber();
      const result = await create(pickup({ actor, channel, manual_total_cents: 1000 }));
      expect(result).toEqual({ ok: false, error: 'invalid_input' });
      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(counts);
      expect(await nextOrderNumber()).toBe(next);
    },
  );

  it('rejects a set total on a delivery by voice with invalid_input and writes nothing', async () => {
    const counts = await orderTableCounts(migrator, a.tenantId);
    const result = await create(
      delivery({ actor: 'voice', channel: 'voice', manual_total_cents: 2000 }),
    );
    expect(result).toEqual({ ok: false, error: 'invalid_input' });
    expect(await orderTableCounts(migrator, a.tenantId)).toEqual(counts);
  });

  it('a replay with the same key and another amount returns the first order; nothing new is written', async () => {
    const key = `manual-total-replay-${randomUUID()}`;
    const first = await create(pickup({ idempotency_key: key, manual_total_cents: 1000 }));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const counts = await orderTableCounts(migrator, a.tenantId);

    const replay = await create(pickup({ idempotency_key: key, manual_total_cents: 800 }));

    expect(replay).toEqual(first);
    expect(await orderTableCounts(migrator, a.tenantId)).toEqual(counts);
    expect(await orderRow(first.order_id)).toMatchObject({
      total_cents: 1000,
      manual_total_cents: 1000,
    });
    const events = await eventsOf(first.order_id);
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({ total_cents: 1000, computed_total_cents: 1200 });
  });

  it('a replay with the same key without the amount returns the order with its first total', async () => {
    const key = `manual-total-replay-${randomUUID()}`;
    const first = await create(pickup({ idempotency_key: key, manual_total_cents: 1000 }));
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    expect(await create(pickup({ idempotency_key: key }))).toEqual(first);
    expect(await orderRow(first.order_id)).toMatchObject({
      total_cents: 1000,
      manual_total_cents: 1000,
    });
    expect(await eventsOf(first.order_id)).toHaveLength(1);
  });
});
