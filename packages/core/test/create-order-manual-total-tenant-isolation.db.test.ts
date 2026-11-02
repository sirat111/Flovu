import { createOrder } from '@fluvo/core';
import type { Cents, CreateOrderInput, CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { orderTableCounts, seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';

// Mandantentrennung beim Gesamtpreis von Hand: Der gesetzte Preis von A (Kopf, Fassung, Ereignis) ist
// fuer B unsichtbar und umgekehrt — angelegt ueber `withTenant`, nachgelesen mit der Laufzeitrolle
// `fluvo_app`, damit RLS greift. Mit den Artikeln von A kann B keinen Preis setzen.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF_A = 'user:0a11ce00-0000-4000-8000-00000000077a';
const STAFF_B = 'user:0a11ce00-0000-4000-8000-00000000077b';

describe('createOrder with a set total honours tenant isolation', () => {
  let migrator: DbClient;
  let app: DbClient;
  let a: QuoteFixture;
  let b: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    a = await seedQuoteFixture(migrator, 'Preis von Hand A');
    b = await seedQuoteFixture(migrator, 'Preis von Hand B');
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  function pickup(items: QuoteFixture, actor: string, manualTotalCents: Cents): CreateOrderInput {
    return {
      order_type: 'pickup',
      channel: 'manual',
      actor,
      idempotency_key: `manual-iso-${randomUUID()}`,
      items: [{ item_id: items.pizza.itemId, variant_id: items.pizza.variantId, quantity: 1 }],
      manual_total_cents: manualTotalCents,
    };
  }

  function create(f: QuoteFixture, input: CreateOrderInput): Promise<CreateOrderResult> {
    return withTenant<CreateOrderResult>(f.tenantId, (tx) => createOrder(tx, input, deps));
  }

  async function visibleAs(
    f: QuoteFixture,
    orderId: string,
  ): Promise<{
    readonly orders: ReadonlyArray<{ total_cents: number; manual_total_cents: number | null }>;
    readonly revisions: ReadonlyArray<{ total_cents: number; manual_total_cents: number | null }>;
    readonly events: ReadonlyArray<{ actor: string; payload: Record<string, unknown> }>;
  }> {
    return runAsTenant(app, f.tenantId, async () => {
      const orders = await app.query<{ total_cents: number; manual_total_cents: number | null }>(
        `select total_cents::int as total_cents, manual_total_cents::int as manual_total_cents
           from orders where id = $1`,
        [orderId],
      );
      const revisions = await app.query<{
        total_cents: number;
        manual_total_cents: number | null;
      }>(
        `select total_cents::int as total_cents, manual_total_cents::int as manual_total_cents
           from order_revisions where order_id = $1`,
        [orderId],
      );
      const events = await app.query<{ actor: string; payload: Record<string, unknown> }>(
        `select actor, payload from order_events where order_id = $1`,
        [orderId],
      );
      return { orders: orders.rows, revisions: revisions.rows, events: events.rows };
    });
  }

  async function manualTotalsVisibleAs(f: QuoteFixture): Promise<readonly number[]> {
    return runAsTenant(app, f.tenantId, async () => {
      const res = await app.query<{ manual_total_cents: number }>(
        `select manual_total_cents::int as manual_total_cents from orders
          where manual_total_cents is not null order by manual_total_cents`,
      );
      return res.rows.map((row) => row.manual_total_cents);
    });
  }

  it('A sees its set total in head, revision and event; B sees none of it', async () => {
    const atA = await create(a, pickup(a, STAFF_A, 1001));
    expect(atA.ok).toBe(true);
    if (!atA.ok) return;

    const asA = await visibleAs(a, atA.order_id);
    expect(asA.orders).toEqual([{ total_cents: 1001, manual_total_cents: 1001 }]);
    expect(asA.revisions).toEqual([{ total_cents: 1001, manual_total_cents: 1001 }]);
    expect(asA.events.map((e) => e.actor)).toEqual([STAFF_A]);
    expect(asA.events[0]?.payload).toMatchObject({
      manual_total: true,
      computed_total_cents: 1200,
    });

    expect(await visibleAs(b, atA.order_id)).toEqual({ orders: [], revisions: [], events: [] });
    expect(await manualTotalsVisibleAs(b)).not.toContain(1001);
  });

  it('B sets its own total; A does not see it and B does not see that of A', async () => {
    const atA = await create(a, pickup(a, STAFF_A, 1002));
    const atB = await create(b, pickup(b, STAFF_B, 2002));
    expect(atA.ok).toBe(true);
    expect(atB.ok).toBe(true);
    if (!atA.ok || !atB.ok) return;

    expect(await visibleAs(a, atB.order_id)).toEqual({ orders: [], revisions: [], events: [] });
    expect(await visibleAs(b, atA.order_id)).toEqual({ orders: [], revisions: [], events: [] });
    expect(await manualTotalsVisibleAs(a)).toContain(1002);
    expect(await manualTotalsVisibleAs(a)).not.toContain(2002);
    expect(await manualTotalsVisibleAs(b)).toContain(2002);
    expect(await manualTotalsVisibleAs(b)).not.toContain(1002);
  });

  it('with the items of A, B cannot set a total: not_found, nothing written at A or B', async () => {
    const aBefore = await orderTableCounts(migrator, a.tenantId);
    const bBefore = await orderTableCounts(migrator, b.tenantId);

    expect(await create(b, pickup(a, STAFF_B, 1003))).toEqual({ ok: false, error: 'not_found' });

    expect(await orderTableCounts(migrator, a.tenantId)).toEqual(aBefore);
    expect(await orderTableCounts(migrator, b.tenantId)).toEqual(bBefore);
  });
});
