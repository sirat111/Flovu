import {
  advanceOrder,
  amendOrder,
  cancelOrder,
  createOrder,
  readBusinessDayClosing,
  readDaySummary,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedOpeningHours,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type {
  AdvanceOrderInput,
  Cents,
  CreateOrderInput,
  CreateOrderResult,
  OrderType,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { POSTAL, seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';

// Summe laut Bons der Tageszahlen (ADR 0033: reine Anzeige, fluvo kassiert nicht). Gezählt wird der zahlbare Betrag
// der gelieferten oder übergebenen Bestellungen, je Bestellung an ihrem Geschäftstag (`business_date`; bei einer
// Vorbestellung der Tag der Wunschzeit) — mit einem Preis von Hand der gesetzte Betrag, bei einer geänderten
// Bestellung die gültige Fassung. Storniert, nicht abgeholt und offen zählen nicht. Übersicht und Tagesabschluss
// nennen dieselbe Zahl. Echte Kern-Befehle, Uhr fest, Laufzeitrolle über `withTenant`. Erfundene Testdaten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
// Mittwoch 2026-10-07, 12:00 Europe/Berlin: der Folgetag.
const WEDNESDAY_NOON_BERLIN = new Date('2026-10-07T10:00:00.000Z');
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000031';
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000032';

describe('completed total of the day figures', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Pizzen zu 1200 Cent; eine Lieferung geht in die Zone Mitte (Gebühr 250).
  async function order(
    f: QuoteFixture,
    opts: {
      readonly type: OrderType;
      readonly pizzas: number;
      readonly manual?: Cents;
      readonly requested?: { readonly date: string; readonly time: string };
    },
  ): Promise<string> {
    const common = {
      channel: 'manual',
      actor: STAFF,
      idempotency_key: `day-total-${randomUUID()}`,
      items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: opts.pizzas }],
      ...(opts.manual === undefined ? {} : { manual_total_cents: opts.manual }),
      ...(opts.requested === undefined ? {} : { requested_time: opts.requested }),
    } as const;
    const input: CreateOrderInput =
      opts.type === 'delivery'
        ? {
            ...common,
            order_type: 'delivery',
            delivery_address: {
              street: 'Erfundene Gasse',
              house_number: '1',
              postal_code: POSTAL.centre,
            },
          }
        : { ...common, order_type: opts.type };
    const result = await withTenant<CreateOrderResult>(f.tenantId, (tx) =>
      createOrder(tx, input, deps),
    );
    if (!result.ok) throw new Error(`createOrder lehnte ab: ${result.error}`);
    return result.order_id;
  }

  async function advance(
    f: QuoteFixture,
    orderId: string,
    to: AdvanceOrderInput['to'],
  ): Promise<void> {
    const input: AdvanceOrderInput =
      to === 'ended_unpaid'
        ? { order_id: orderId, role: 'annahme', actor: STAFF, to, reason: 'nicht_abgeholt' }
        : { order_id: orderId, role: 'annahme', actor: STAFF, to };
    const result = await withTenant(f.tenantId, (tx) => advanceOrder(tx, input, deps));
    if (!result.ok) throw new Error(`advanceOrder lehnte ab: ${result.error}`);
  }

  // Aus `received` mit Absage, aus einem Endzustand als Reklamation (nur Inhaber).
  async function cancel(
    f: Pick<QuoteFixture, 'tenantId'>,
    orderId: string,
    reason: 'kunde_abgesagt' | 'reklamation',
  ): Promise<void> {
    const result = await withTenant(f.tenantId, (tx) =>
      cancelOrder(tx, { order_id: orderId, role: 'owner', actor: OWNER, reason }, deps),
    );
    if (!result.ok) throw new Error(`cancelOrder lehnte ab: ${result.error}`);
  }

  async function amendToPizzas(f: QuoteFixture, orderId: string, pizzas: number): Promise<void> {
    const result = await withTenant(f.tenantId, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: STAFF,
          idempotency_key: `day-total-amend-${randomUUID()}`,
          items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: pizzas }],
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`amendOrder lehnte ab: ${result.error}`);
  }

  // Das Endereignis schreiben die Kern-Befehle mit der Zeit der Datenbank; für einen anderen Tag wird die Bestellung
  // deshalb roh angelegt, mit Endereignis zur angegebenen Zeit.
  async function insertEnded(
    tenantId: string,
    opts: {
      readonly status: 'handed_over' | 'delivered' | 'cancelled';
      readonly businessDate: string;
      readonly endedAt: string;
      readonly totalCents: Cents;
    },
  ): Promise<string> {
    const id = randomUUID();
    const payload =
      opts.status === 'cancelled'
        ? '{"to":"cancelled","reason_code":"fehleingabe"}'
        : `{"to":"${opts.status}"}`;
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'pickup', $4, $5::date, 'manual', $6, $6)`,
        [id, tenantId, id, opts.status, opts.businessDate, opts.totalCents],
      );
      await migrator.query(
        `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
         values ($1, 1, $2, $3, $4::jsonb, $5, $6::timestamptz)`,
        [tenantId, id, `order.${opts.status}`, payload, STAFF, opts.endedAt],
      );
    });
    return id;
  }

  async function closingTotal(tenantId: string, date: string): Promise<Cents> {
    const closing = await withTenant(tenantId, (tx) =>
      readBusinessDayClosing(tx, TUESDAY_NOON_BERLIN, date),
    );
    if (!closing.ok) throw new Error(`readBusinessDayClosing: ${closing.error}`);
    return closing.closing.completed_total_cents;
  }

  async function totals(tenantId: string): Promise<{ summary: Cents; closing: Cents }> {
    const summary = await withTenant(tenantId, (tx) => readDaySummary(tx, TUESDAY_NOON_BERLIN));
    const closing = await withTenant(tenantId, (tx) =>
      readBusinessDayClosing(tx, TUESDAY_NOON_BERLIN, null),
    );
    if (!closing.ok) throw new Error(`readBusinessDayClosing: ${closing.error}`);
    return {
      summary: summary.completed_total_cents,
      closing: closing.closing.completed_total_cents,
    };
  }

  it('sums the payable amount of delivered and handed over orders, nothing else', async () => {
    const f = await seedQuoteFixture(migrator, 'Tagessumme gemischt');
    // Übergeben: 1200.
    await advance(f, await order(f, { type: 'pickup', pizzas: 1 }), 'handed_over');
    // Geliefert: 2 × 1200 + 250 Gebühr = 2650.
    await advance(f, await order(f, { type: 'delivery', pizzas: 2 }), 'delivered');
    // Zählen nicht: offen, storniert, nicht abgeholt, und übergeben, danach storniert.
    await order(f, { type: 'pickup', pizzas: 3 });
    await cancel(f, await order(f, { type: 'pickup', pizzas: 4 }), 'kunde_abgesagt');
    await advance(f, await order(f, { type: 'pickup', pizzas: 5 }), 'ended_unpaid');
    const reclaimed = await order(f, { type: 'takeaway', pizzas: 6 });
    await advance(f, reclaimed, 'handed_over');
    await cancel(f, reclaimed, 'reklamation');

    expect(await totals(f.tenantId)).toEqual({ summary: 3850, closing: 3850 });
  });

  it('counts a set total instead of the computed one', async () => {
    const f = await seedQuoteFixture(migrator, 'Tagessumme Preis von Hand');
    // Berechnet wären 1200; von Hand 1000.
    await advance(f, await order(f, { type: 'pickup', pizzas: 1, manual: 1000 }), 'handed_over');

    expect(await totals(f.tenantId)).toEqual({ summary: 1000, closing: 1000 });
  });

  it('counts the valid revision of an amended order', async () => {
    const f = await seedQuoteFixture(migrator, 'Tagessumme geaendert');
    const amended = await order(f, { type: 'pickup', pizzas: 1 });
    await amendToPizzas(f, amended, 3);
    await advance(f, amended, 'handed_over');
    // Erst mit Preis von Hand, dann geändert: der gesetzte Preis entfällt, es gilt die neue Rechnung.
    const reset = await order(f, { type: 'pickup', pizzas: 1, manual: 500 });
    await amendToPizzas(f, reset, 2);
    await advance(f, reset, 'handed_over');

    expect(await totals(f.tenantId)).toEqual({ summary: 6000, closing: 6000 });
  });

  it('is 0 on a day without orders', async () => {
    const tenant = await seedTenant(migrator);

    expect(await totals(tenant.id)).toEqual({ summary: 0, closing: 0 });
  });

  it('is 0 while every order of the day is still open', async () => {
    const f = await seedQuoteFixture(migrator, 'Tagessumme nur offen');
    await order(f, { type: 'pickup', pizzas: 2 });

    expect(await totals(f.tenantId)).toEqual({ summary: 0, closing: 0 });
  });

  it('counts an order on its business day, even when it is handed over the day after', async () => {
    const tenant = await seedTenant(migrator);
    // Gestern angenommen, heute übergeben: gehört zur Tagesmenge von heute, die Summe aber zu gestern.
    await insertEnded(tenant.id, {
      status: 'handed_over',
      businessDate: '2026-10-05',
      endedAt: '2026-10-06T08:00:00.000Z',
      totalCents: 1200,
    });

    expect(await totals(tenant.id)).toEqual({ summary: 0, closing: 0 });
    expect(await closingTotal(tenant.id, '2026-10-05')).toBe(1200);
  });

  it('gives the total of a past day on the closing page of that day', async () => {
    const tenant = await seedTenant(migrator);
    await insertEnded(tenant.id, {
      status: 'handed_over',
      businessDate: '2026-10-05',
      endedAt: '2026-10-05T17:00:00.000Z',
      totalCents: 2400,
    });
    await insertEnded(tenant.id, {
      status: 'delivered',
      businessDate: '2026-10-05',
      endedAt: '2026-10-05T18:00:00.000Z',
      totalCents: 2650,
    });
    // Zählt nicht: gestern storniert.
    await insertEnded(tenant.id, {
      status: 'cancelled',
      businessDate: '2026-10-05',
      endedAt: '2026-10-05T18:30:00.000Z',
      totalCents: 900,
    });
    // Heute angenommen und übergeben: gehört nur zu heute.
    await insertEnded(tenant.id, {
      status: 'handed_over',
      businessDate: '2026-10-06',
      endedAt: '2026-10-06T09:00:00.000Z',
      totalCents: 1200,
    });

    expect(await closingTotal(tenant.id, '2026-10-05')).toBe(5050);
    expect(await totals(tenant.id)).toEqual({ summary: 1200, closing: 1200 });
  });

  it('counts a preorder for tomorrow on the business day of its requested time, not today', async () => {
    const f = await seedQuoteFixture(migrator, 'Tagessumme Vorbestellung');
    await seedOpeningHours(migrator, f.tenantId, {
      weekday: 3,
      openTime: '11:00',
      closeTime: '22:00',
    });
    const preorder = await order(f, {
      type: 'pickup',
      pizzas: 1,
      requested: { date: '2026-10-07', time: '19:00' },
    });
    await advance(f, preorder, 'handed_over');

    expect(await totals(f.tenantId)).toEqual({ summary: 0, closing: 0 });
    const tomorrow = await withTenant(f.tenantId, (tx) =>
      readDaySummary(tx, WEDNESDAY_NOON_BERLIN),
    );
    expect(tomorrow.business_date).toBe('2026-10-07');
    expect(tomorrow.completed_total_cents).toBe(1200);
  });

  it('a reclamation on the next day lowers the total of the day before while it is not closed', async () => {
    const tenant = await seedTenant(migrator);
    const reclaimed = await insertEnded(tenant.id, {
      status: 'handed_over',
      businessDate: '2026-10-05',
      endedAt: '2026-10-05T17:00:00.000Z',
      totalCents: 1200,
    });
    await insertEnded(tenant.id, {
      status: 'delivered',
      businessDate: '2026-10-05',
      endedAt: '2026-10-05T18:00:00.000Z',
      totalCents: 2650,
    });
    expect(await closingTotal(tenant.id, '2026-10-05')).toBe(3850);

    await cancel({ tenantId: tenant.id }, reclaimed, 'reklamation');

    expect(await closingTotal(tenant.id, '2026-10-05')).toBe(2650);
  });

  it('two tenants: the total of one restaurant never shows up at the other', async () => {
    const a = await seedQuoteFixture(migrator, 'Tagessumme A');
    const b = await seedQuoteFixture(migrator, 'Tagessumme B');
    await advance(a, await order(a, { type: 'pickup', pizzas: 1 }), 'handed_over');
    await advance(b, await order(b, { type: 'pickup', pizzas: 2 }), 'handed_over');
    await advance(b, await order(b, { type: 'delivery', pizzas: 2 }), 'delivered');

    expect(await totals(a.tenantId)).toEqual({ summary: 1200, closing: 1200 });
    expect(await totals(b.tenantId)).toEqual({ summary: 5050, closing: 5050 });
  });
});
