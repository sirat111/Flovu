import {
  amendOrder,
  cancelOrder,
  createOrder,
  readDayOrders,
  readOrderDetail,
  readOrderHistory,
  readTodayOrders,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import type {
  AmendOrderResult,
  CancelOrderResult,
  Cents,
  CreateOrderInput,
  CreateOrderResult,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { POSTAL, seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';

// Gesamtpreis von Hand in den Lesewegen (ADR 0048 §7, Q10). `total_cents` bleibt ueberall der
// zahlbare Betrag. Dazu:
//  - Detail: `manual_total: { computed_total_cents } | null` — berechnet = Warenwert + Gebuehr;
//  - Uebersicht (offen, erledigt) und „Heute": `manual_total: boolean`, kein Betrag;
//  - Verlauf: `order.created` mit `manual_total`, `order.amended` mit `manual_total_cleared` — nie
//    ein Betrag; aeltere Ereignisse ohne die Felder gelten als `false`.
// Nach einer Aenderung gilt die berechnete Summe, der Kopf traegt keinen gesetzten Preis mehr; das
// Anlege-Ereignis bleibt, wie es war. Zwei Tenants: A sieht nie B. Gelesen wird ueber `withTenant`
// mit der Laufzeitrolle `fluvo_app`; Uhr und IDs werden hereingereicht.

const NOW = TUESDAY_NOON_BERLIN;
const deps = fixedDeps(NOW);
const STAFF_A = 'user:0a11ce00-0000-4000-8000-0000000007a1';
const STAFF_B = 'user:0a11ce00-0000-4000-8000-0000000007b1';
const LIST_LIMIT = 500;

describe('order read paths — a manually set total', () => {
  let migrator: DbClient;
  let a: QuoteFixture;
  let b: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedQuoteFixture(migrator, 'Lesewege Preis von Hand A');
    b = await seedQuoteFixture(migrator, 'Lesewege Preis von Hand B');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function actorOf(f: QuoteFixture): string {
    return f === b ? STAFF_B : STAFF_A;
  }

  function manualField(manualTotalCents: Cents | undefined): { manual_total_cents?: Cents } {
    return manualTotalCents === undefined ? {} : { manual_total_cents: manualTotalCents };
  }

  // Eine Pizza zu 1200 Cent zum Abholen.
  function pickup(f: QuoteFixture, manualTotalCents?: Cents): CreateOrderInput {
    return {
      order_type: 'pickup',
      channel: 'manual',
      actor: actorOf(f),
      idempotency_key: `reads-manual-${randomUUID()}`,
      items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 1 }],
      ...manualField(manualTotalCents),
    };
  }

  // Zwei Pizzen (2400 Cent) in die Zone Mitte, Gebuehr 250 → berechnet 2650.
  function delivery(f: QuoteFixture, manualTotalCents?: Cents): CreateOrderInput {
    return {
      order_type: 'delivery',
      channel: 'manual',
      actor: actorOf(f),
      idempotency_key: `reads-manual-${randomUUID()}`,
      contact_name: 'Testkunde Lesewege (erfunden)',
      items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 2 }],
      delivery_address: {
        street: 'Erfundene Gasse',
        house_number: '7',
        postal_code: POSTAL.centre,
      },
      ...manualField(manualTotalCents),
    };
  }

  async function place(f: QuoteFixture, input: CreateOrderInput): Promise<string> {
    const result = await withTenant<CreateOrderResult>(f.tenantId, (tx) =>
      createOrder(tx, input, deps),
    );
    if (!result.ok) throw new Error(`createOrder lehnte ab: ${result.error}`);
    return result.order_id;
  }

  async function amendToTwoPizzas(f: QuoteFixture, orderId: string): Promise<void> {
    const result = await withTenant<AmendOrderResult>(f.tenantId, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: actorOf(f),
          idempotency_key: `reads-manual-amend-${randomUUID()}`,
          items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 2 }],
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`amendOrder lehnte ab: ${result.error}`);
  }

  async function cancel(f: QuoteFixture, orderId: string): Promise<void> {
    const result = await withTenant<CancelOrderResult>(f.tenantId, (tx) =>
      cancelOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: actorOf(f), reason: 'kunde_abgesagt' },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`cancelOrder lehnte ab: ${result.error}`);
  }

  function detail(f: QuoteFixture, orderId: string) {
    return withTenant(f.tenantId, (tx) => readOrderDetail(tx, orderId));
  }

  async function openRow(f: QuoteFixture, orderId: string): Promise<unknown> {
    const page = await withTenant(f.tenantId, (tx) => readTodayOrders(tx, 'open', NOW));
    return page.orders.find((row) => row.id === orderId);
  }

  // Die DB stempelt `occurred_at` selbst; „erledigt heute" wird mit genau dieser zurueckgelesenen Zeit
  // gelesen, nicht mit einer Uhr beim Lesen.
  async function endedAt(f: QuoteFixture, orderId: string): Promise<Date> {
    return runAsTenant(migrator, f.tenantId, async () => {
      const res = await migrator.query<{ occurred_at: Date | string }>(
        `select occurred_at from order_events
          where order_id = $1 and type = 'order.cancelled' order by seq desc limit 1`,
        [orderId],
      );
      const at = res.rows[0]?.occurred_at;
      if (at === undefined) throw new Error('Storno-Ereignis erwartet');
      return new Date(at);
    });
  }

  async function doneRow(f: QuoteFixture, orderId: string, at: Date): Promise<unknown> {
    const page = await withTenant(f.tenantId, (tx) => readTodayOrders(tx, 'done', at));
    return page.orders.find((row) => row.id === orderId);
  }

  async function dayRow(f: QuoteFixture, orderId: string): Promise<unknown> {
    const page = await withTenant(f.tenantId, (tx) =>
      readDayOrders(tx, NOW, { limit: LIST_LIMIT }),
    );
    return page.orders.find((row) => row.id === orderId);
  }

  async function history(f: QuoteFixture, orderId: string) {
    const result = await withTenant(f.tenantId, (tx) => readOrderHistory(tx, orderId));
    if (!result.ok) throw new Error('Verlauf erwartet');
    expect(result.skipped).toEqual([]);
    return result.history;
  }

  // Kein Feld eines Verlaufseintrags darf einen Betrag tragen.
  function amountKeys(entries: readonly object[]): string[] {
    return entries.flatMap((entry) => Object.keys(entry).filter((key) => key.endsWith('_cents')));
  }

  describe('detail', () => {
    it('a delivery with a set total: payable total, computed total = goods + fee next to it', async () => {
      const orderId = await place(a, delivery(a, 2000));
      const result = await detail(a, orderId);
      expect(result).toMatchObject({
        ok: true,
        detail: {
          subtotal_cents: 2400,
          total_cents: 2000,
          delivery: { fee_cents: 250 },
          manual_total: { computed_total_cents: 2650 },
        },
      });
    });

    it('a pickup with a set total of 0 cents', async () => {
      const orderId = await place(a, pickup(a, 0));
      expect(await detail(a, orderId)).toMatchObject({
        ok: true,
        detail: { total_cents: 0, manual_total: { computed_total_cents: 1200 } },
      });
    });

    it('without a set total and with a set total equal to the computed total: null', async () => {
      const plain = await place(a, pickup(a));
      const equal = await place(a, pickup(a, 1200));
      for (const orderId of [plain, equal]) {
        expect(await detail(a, orderId)).toMatchObject({
          ok: true,
          detail: { total_cents: 1200, manual_total: null },
        });
      }
    });

    it('after an amendment the computed total applies and the set total is gone', async () => {
      const orderId = await place(a, pickup(a, 1000));
      await amendToTwoPizzas(a, orderId);
      expect(await detail(a, orderId)).toMatchObject({
        ok: true,
        detail: { current_revision: 2, total_cents: 2400, manual_total: null },
      });
    });
  });

  describe('overview and today lists', () => {
    it('open overview: marker true for a set total, false otherwise, no amount', async () => {
      const manual = await place(a, pickup(a, 1000));
      const plain = await place(a, pickup(a));
      const manualRow = await openRow(a, manual);
      expect(manualRow).toMatchObject({ total_cents: 1000, manual_total: true });
      expect(manualRow).not.toHaveProperty('computed_total_cents');
      expect(await openRow(a, plain)).toMatchObject({ total_cents: 1200, manual_total: false });
    });

    it('done overview: a cancelled order keeps its marker', async () => {
      const manual = await place(a, delivery(a, 2000));
      const plain = await place(a, delivery(a));
      await cancel(a, manual);
      await cancel(a, plain);
      expect(await doneRow(a, manual, await endedAt(a, manual))).toMatchObject({
        status: 'cancelled',
        total_cents: 2000,
        manual_total: true,
      });
      expect(await doneRow(a, plain, await endedAt(a, plain))).toMatchObject({
        total_cents: 2650,
        manual_total: false,
      });
    });

    it('today: marker true for a set total, false otherwise, no amount', async () => {
      const manual = await place(a, delivery(a, 2000));
      const plain = await place(a, delivery(a));
      const manualRow = await dayRow(a, manual);
      expect(manualRow).toMatchObject({ total_cents: 2000, manual_total: true });
      expect(manualRow).not.toHaveProperty('computed_total_cents');
      expect(await dayRow(a, plain)).toMatchObject({ total_cents: 2650, manual_total: false });
    });

    it('after an amendment the marker is false in every list', async () => {
      const orderId = await place(a, pickup(a, 1000));
      await amendToTwoPizzas(a, orderId);
      expect(await openRow(a, orderId)).toMatchObject({ total_cents: 2400, manual_total: false });
      expect(await dayRow(a, orderId)).toMatchObject({ total_cents: 2400, manual_total: false });
    });
  });

  describe('history', () => {
    it('order.created says that a total was set, never the amounts', async () => {
      const manual = await place(a, delivery(a, 2000));
      const plain = await place(a, delivery(a));

      const manualHistory = await history(a, manual);
      expect(manualHistory).toEqual([
        expect.objectContaining({ type: 'order.created', channel: 'manual', manual_total: true }),
      ]);
      expect(amountKeys(manualHistory)).toEqual([]);

      expect(await history(a, plain)).toEqual([
        expect.objectContaining({ type: 'order.created', manual_total: false }),
      ]);
    });

    it('order.amended says that the set total was cleared; order.created keeps its marker', async () => {
      const orderId = await place(a, pickup(a, 1000));
      await amendToTwoPizzas(a, orderId);
      const entries = await history(a, orderId);
      expect(entries).toEqual([
        expect.objectContaining({ type: 'order.created', manual_total: true }),
        expect.objectContaining({
          type: 'order.amended',
          revision: 2,
          manual_total_cleared: true,
        }),
      ]);
      expect(amountKeys(entries)).toEqual([]);
    });

    it('amending an order without a set total: cleared is false', async () => {
      const orderId = await place(a, pickup(a));
      await amendToTwoPizzas(a, orderId);
      expect(await history(a, orderId)).toEqual([
        expect.objectContaining({ type: 'order.created', manual_total: false }),
        expect.objectContaining({ type: 'order.amended', manual_total_cleared: false }),
      ]);
    });

    // Legt eine Bestellung mit genau diesen Ereignissen roh an (Eigentuemer-Rolle unter Tenant-Kontext),
    // damit auch alte und kaputte Payloads lesbar werden, die der Kern nie schreibt.
    async function insertRawOrder(
      events: ReadonlyArray<readonly [number, string, unknown]>,
    ): Promise<string> {
      const id = randomUUID();
      const at = '2026-10-06T08:00:00.000Z';
      await runAsTenant(migrator, a.tenantId, async () => {
        await migrator.query(
          `insert into orders
             (id, tenant_id, order_number, order_type, status, business_date, channel,
              subtotal_cents, total_cents, created_at)
           values ($1, $2, $4, 'pickup', 'received', '2026-10-06'::date, 'voice', 1200, 1200,
                   $3::timestamptz)`,
          [id, a.tenantId, at, id],
        );
        for (const [seq, type, payload] of events) {
          await migrator.query(
            `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
             values ($1, $2, $3, $4, $5::jsonb, $6, $7::timestamptz)`,
            [a.tenantId, seq, id, type, JSON.stringify(payload), STAFF_A, at],
          );
        }
      });
      return id;
    }

    async function fullHistory(orderId: string) {
      const result = await withTenant(a.tenantId, (tx) => readOrderHistory(tx, orderId));
      if (!result.ok) throw new Error('Verlauf erwartet');
      return result;
    }

    const CREATED_BASE = { channel: 'voice', subtotal_cents: 1200, total_cents: 1200 } as const;
    const AMENDED_BASE = {
      from_revision: 1,
      to_revision: 2,
      from_total_cents: 1200,
      to_total_cents: 2400,
    } as const;

    it('older events without the fields read as false, nothing reported', async () => {
      const id = await insertRawOrder([
        [1, 'order.created', CREATED_BASE],
        [2, 'order.amended', AMENDED_BASE],
      ]);
      const result = await fullHistory(id);
      expect(result.history).toEqual([
        expect.objectContaining({ type: 'order.created', manual_total: false }),
        expect.objectContaining({ type: 'order.amended', manual_total_cleared: false }),
      ]);
      expect(result.skipped).toEqual([]);
      expect(result.degraded).toEqual([]);
    });

    it('a well-formed set total read raw: marker true, nothing reported', async () => {
      const id = await insertRawOrder([
        [1, 'order.created', { ...CREATED_BASE, manual_total: true, computed_total_cents: 1500 }],
      ]);
      const result = await fullHistory(id);
      expect(result.history).toEqual([
        expect.objectContaining({ type: 'order.created', manual_total: true }),
      ]);
      expect(result.degraded).toEqual([]);
    });

    it.each([
      ['null', { manual_total: null }],
      ['a string', { manual_total: 'true' }],
      ['an amount', { manual_total: 1200 }],
      ['true without the computed total', { manual_total: true }],
      ['true with an invalid computed total', { manual_total: true, computed_total_cents: -1 }],
    ])(
      'order.created with %s: the entry stays with marker false and is reported as degraded',
      async (_label, payload) => {
        const id = await insertRawOrder([[1, 'order.created', { ...CREATED_BASE, ...payload }]]);
        const result = await fullHistory(id);
        expect(result.history).toEqual([
          expect.objectContaining({ type: 'order.created', channel: 'voice', manual_total: false }),
        ]);
        expect(result.skipped).toEqual([]);
        expect(result.degraded).toEqual([{ seq: 1, type: 'order.created', field: 'manual_total' }]);
      },
    );

    it.each([
      ['null', null],
      ['a string', 'true'],
      ['a number', 1],
    ])(
      'order.amended with %s: the entry stays with marker false and is reported as degraded',
      async (_label, value) => {
        const id = await insertRawOrder([
          [1, 'order.created', CREATED_BASE],
          [2, 'order.amended', { ...AMENDED_BASE, manual_total_cleared: value }],
        ]);
        const result = await fullHistory(id);
        expect(result.history).toEqual([
          expect.objectContaining({ type: 'order.created', manual_total: false }),
          expect.objectContaining({
            type: 'order.amended',
            revision: 2,
            manual_total_cleared: false,
          }),
        ]);
        expect(result.skipped).toEqual([]);
        expect(result.degraded).toEqual([
          { seq: 2, type: 'order.amended', field: 'manual_total_cleared' },
        ]);
      },
    );
    it.each([
      ['an array', []],
      ['a string', 'x'],
    ])(
      'order.created whose payload is %s: no throw, the entry is skipped and reported',
      async (_label, payload) => {
        const id = await insertRawOrder([[1, 'order.created', payload]]);
        const result = await fullHistory(id);
        expect(result.history).toEqual([]);
        expect(result.skipped).toEqual([
          expect.objectContaining({ seq: 1, type: 'order.created' }),
        ]);
        expect(result.degraded).toEqual([]);
      },
    );

    it.each([
      ['manual_total false', { manual_total: false, computed_total_cents: 1450 }],
      ['no manual_total', { computed_total_cents: 1450 }],
    ])(
      'order.created with a computed total and %s: entry stays with marker false, reported as degraded',
      async (_label, payload) => {
        const id = await insertRawOrder([[1, 'order.created', { ...CREATED_BASE, ...payload }]]);
        const result = await fullHistory(id);
        expect(result.history).toEqual([
          expect.objectContaining({ type: 'order.created', manual_total: false }),
        ]);
        expect(result.skipped).toEqual([]);
        expect(result.degraded).toEqual([{ seq: 1, type: 'order.created', field: 'manual_total' }]);
      },
    );
  });

  describe('two tenants', () => {
    it('A reads its marker and computed total; B sees nothing of the order of A', async () => {
      const atA = await place(a, delivery(a, 2000));

      expect(await detail(a, atA)).toMatchObject({
        ok: true,
        detail: { total_cents: 2000, manual_total: { computed_total_cents: 2650 } },
      });
      expect(await openRow(a, atA)).toMatchObject({ manual_total: true });
      expect(await dayRow(a, atA)).toMatchObject({ manual_total: true });
      expect(await history(a, atA)).toEqual([
        expect.objectContaining({ type: 'order.created', manual_total: true }),
      ]);

      expect(await detail(b, atA)).toEqual({ ok: false, reason: 'not_found' });
      expect(await openRow(b, atA)).toBeUndefined();
      expect(await dayRow(b, atA)).toBeUndefined();
      expect(await withTenant(b.tenantId, (tx) => readOrderHistory(tx, atA))).toEqual({
        ok: false,
        reason: 'not_found',
      });
    });

    it('B reads its own set total; A sees neither its order nor its marker', async () => {
      const atB = await place(b, pickup(b, 900));
      const atA = await place(a, pickup(a));

      expect(await detail(b, atB)).toMatchObject({
        ok: true,
        detail: { total_cents: 900, manual_total: { computed_total_cents: 1200 } },
      });
      expect(await dayRow(b, atB)).toMatchObject({ manual_total: true });
      expect(await openRow(a, atA)).toMatchObject({ manual_total: false });

      expect(await detail(a, atB)).toEqual({ ok: false, reason: 'not_found' });
      expect(await withTenant(a.tenantId, (tx) => readOrderHistory(tx, atB))).toEqual({
        ok: false,
        reason: 'not_found',
      });
      expect(await openRow(a, atB)).toBeUndefined();
      expect(await dayRow(a, atB)).toBeUndefined();
    });

    it('a cancelled order of A with a set total is not in the done list of B', async () => {
      const atA = await place(a, pickup(a, 1000));
      await cancel(a, atA);
      expect(await doneRow(a, atA, await endedAt(a, atA))).toMatchObject({ manual_total: true });
      expect(await doneRow(b, atA, await endedAt(a, atA))).toBeUndefined();
    });
  });
});
