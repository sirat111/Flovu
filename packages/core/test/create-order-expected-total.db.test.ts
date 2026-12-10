import { closeBusinessDay, createOrder, updateMenuItem } from '@fluvo/core';
import type { Cents, CreateOrderInput, CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  orderTableCounts,
  POSTAL,
  seedQuoteFixture,
  TUESDAY_BEFORE_OPEN_BERLIN,
  type QuoteFixture,
} from './helpers/quote-fixture.js';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedDailyPriceOffer,
  seedOfferItem,
  seedOrderableItem,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';

// Erwartete Gesamtsumme: Angelegt wird nur, was dem Anrufer vorgelesen wurde. Der Aufrufer nennt die Summe der
// Zusammenfassung; der Kern rechnet wie immer und vergleicht danach, vor dem Schreiben, in derselben Transaktion.
// Verglichen wird der zahlbare Betrag (`orders.total_cents`): Warenwert nach Extras und Angeboten, bei Lieferung mit
// Gebuehr. Weicht er ab, entsteht nichts — keine Bestellung, kein `order.created`, keine Bestellnummer — und das
// Ergebnis nennt die neu gerechnete Summe. Ein Replay liefert die bestehende Bestellung, auch wenn sich der Preis
// inzwischen geaendert hat. Alles als Laufzeitrolle gegen echtes PostgreSQL, die Uhr hereingereicht.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const OWNER_UUID = '0a11ce00-0000-4000-8000-000000000205';
const OWNER = `user:${OWNER_UUID}`;
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000206';
const CONTACT_NAME = 'Erika Beispiel (erfunden)';
const CONTACT_PHONE = '+49 30 23125 205';
const STREET = 'Erfundene Gasse';
const TUESDAY = 2;
// Geschaeftstag von TUESDAY_NOON_BERLIN.
const TUESDAY_DATE = '2026-10-06';

interface EventRow {
  readonly type: string;
  readonly payload: Record<string, unknown>;
}

describe('createOrder — only what was read back to the caller is created', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: QuoteFixture;
  let b: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedQuoteFixture(migrator, 'Erwartete Summe A');
    b = await seedQuoteFixture(migrator, 'Erwartete Summe B');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  interface Line {
    readonly dish: OrderableItem;
    readonly quantity?: number;
    readonly option_ids?: readonly string[];
  }

  interface Extra {
    readonly expected_total_cents?: Cents;
    readonly idempotency_key?: string;
    readonly postal_code?: string;
  }

  function itemsOf(lines: readonly Line[]): CreateOrderInput['items'] {
    return lines.map((line) => ({
      item_id: line.dish.itemId,
      variant_id: line.dish.variantId,
      quantity: line.quantity ?? 1,
      ...(line.option_ids === undefined ? {} : { option_ids: line.option_ids }),
    }));
  }

  function expectedField(extra: Extra): { readonly expected_total_cents?: Cents } {
    return extra.expected_total_cents === undefined
      ? {}
      : { expected_total_cents: extra.expected_total_cents };
  }

  function pickup(lines: readonly Line[], extra: Extra = {}): CreateOrderInput {
    return {
      order_type: 'pickup',
      channel: 'voice',
      actor: 'voice',
      idempotency_key: extra.idempotency_key ?? `expected-total-${randomUUID()}`,
      items: itemsOf(lines),
      contact_name: CONTACT_NAME,
      contact_phone: CONTACT_PHONE,
      ...expectedField(extra),
    };
  }

  // Zone Mitte: Gebuehr 250, Mindestbestellwert 1500.
  function delivery(lines: readonly Line[], extra: Extra = {}): CreateOrderInput {
    return {
      order_type: 'delivery',
      channel: 'voice',
      actor: 'voice',
      idempotency_key: extra.idempotency_key ?? `expected-total-${randomUUID()}`,
      items: itemsOf(lines),
      contact_name: CONTACT_NAME,
      contact_phone: CONTACT_PHONE,
      delivery_address: {
        street: STREET,
        house_number: '1',
        postal_code: extra.postal_code ?? POSTAL.centre,
      },
      ...expectedField(extra),
    };
  }

  function create(
    f: QuoteFixture,
    input: CreateOrderInput,
    now: Date = TUESDAY_NOON_BERLIN,
  ): Promise<CreateOrderResult> {
    return withTenant<CreateOrderResult>(f.tenantId, (tx) =>
      createOrder(tx, input, fixedDeps(now)),
    );
  }

  // Ein eigenes Gericht je Fall, damit eine Preisaenderung keinen anderen Fall beruehrt.
  function seedDish(f: QuoteFixture, priceCents: Cents, name: string): Promise<OrderableItem> {
    return seedOrderableItem(migrator, f.tenantId, f.categoryId, { name, priceCents });
  }

  async function changePrice(f: QuoteFixture, dish: OrderableItem, priceCents: Cents) {
    const result = await withTenant(f.tenantId, (tx) =>
      updateMenuItem(
        tx,
        {
          role: 'owner',
          actor: OWNER,
          item_id: dish.itemId,
          variant_prices: [{ variant_id: dish.variantId, price_cents: priceCents }],
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: true, changed: true });
  }

  async function totalOf(f: QuoteFixture, orderId: string): Promise<number | undefined> {
    return runAsTenant(reader, f.tenantId, async () => {
      const res = await reader.query<{ total_cents: number }>(
        `select total_cents::int as total_cents from orders where id = $1`,
        [orderId],
      );
      return res.rows[0]?.total_cents;
    });
  }

  async function eventsOf(f: QuoteFixture, orderId: string): Promise<readonly EventRow[]> {
    return runAsTenant(reader, f.tenantId, async () => {
      const res = await reader.query<EventRow>(
        `select type, payload from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  async function ordersWithKey(f: QuoteFixture, key: string): Promise<number> {
    return runAsTenant(reader, f.tenantId, async () => {
      const res = await reader.query<{ n: number }>(
        `select count(*)::int as n from orders where idempotency_key = $1`,
        [key],
      );
      return res.rows[0]?.n ?? -1;
    });
  }

  function createdOrderId(result: CreateOrderResult): string {
    if (!result.ok) throw new Error(`createOrder lehnte ab: ${result.error}`);
    return result.order_id;
  }

  describe('the expected total matches', () => {
    it('creates a pickup whose total is the expected total, with one order.created', async () => {
      const result = await create(a, pickup([{ dish: a.pizza }], { expected_total_cents: 1200 }));
      expect(result).toMatchObject({ ok: true, status: 'received' });
      const orderId = createdOrderId(result);

      expect(await totalOf(a, orderId)).toBe(1200);
      const events = await eventsOf(a, orderId);
      expect(events.map((e) => e.type)).toEqual(['order.created']);
      expect(events[0]?.payload).toMatchObject({ total_cents: 1200 });
    });

    // Die Summe einer Lieferung ist mit Gebuehr: zwei Pizzen 2400 + 250.
    it('compares a delivery including the delivery fee', async () => {
      const result = await create(
        a,
        delivery([{ dish: a.pizza, quantity: 2 }], { expected_total_cents: 2650 }),
      );
      expect(result).toMatchObject({ ok: true });
      expect(await totalOf(a, createdOrderId(result))).toBe(2650);
    });

    // Pizza 1200 mit Basilikum 50.
    it('compares the total including the surcharges of extras', async () => {
      const result = await create(
        a,
        pickup([{ dish: a.pizza, option_ids: [a.pizzaOptions.basil] }], {
          expected_total_cents: 1250,
        }),
      );
      expect(result).toMatchObject({ ok: true });
      expect(await totalOf(a, createdOrderId(result))).toBe(1250);
    });

    it('compares the total after a daily-price offer', async () => {
      const dish = await seedDish(a, 1000, 'Pasta Angebot (erfunden)');
      const offerId = await seedDailyPriceOffer(migrator, a.tenantId, {
        name: 'Dienstagspasta (erfunden)',
        priceCents: 800,
        weekdays: [TUESDAY],
      });
      await seedOfferItem(migrator, a.tenantId, { offerId, itemId: dish.itemId });

      // Zwei zu 800 statt 1000, dazu die Gebuehr 250.
      const result = await create(
        a,
        delivery([{ dish, quantity: 2 }], { expected_total_cents: 1850 }),
      );
      expect(result).toMatchObject({ ok: true });
      expect(await totalOf(a, createdOrderId(result))).toBe(1850);

      const before = await orderTableCounts(migrator, a.tenantId);
      expect(
        await create(a, delivery([{ dish, quantity: 2 }], { expected_total_cents: 2250 })),
      ).toEqual({ ok: false, error: 'total_changed', total_cents: 1850 });
      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
    });
  });

  describe('the expected total differs', () => {
    it('rejects with total_changed and the new total when the price rose after the summary; nothing is written', async () => {
      const dish = await seedDish(a, 1100, 'Calzone teurer (erfunden)');
      await changePrice(a, dish, 1300);
      const key = `expected-total-${randomUUID()}`;
      const before = await orderTableCounts(migrator, a.tenantId);

      const result = await create(
        a,
        pickup([{ dish }], { expected_total_cents: 1100, idempotency_key: key }),
      );

      expect(result).toEqual({ ok: false, error: 'total_changed', total_cents: 1300 });
      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
      expect(await ordersWithKey(a, key)).toBe(0);
    });

    it('rejects with total_changed when the price fell after the summary', async () => {
      const dish = await seedDish(a, 1100, 'Calzone billiger (erfunden)');
      await changePrice(a, dish, 900);
      const before = await orderTableCounts(migrator, a.tenantId);

      expect(await create(a, pickup([{ dish }], { expected_total_cents: 1100 }))).toEqual({
        ok: false,
        error: 'total_changed',
        total_cents: 900,
      });
      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
    });

    it('rejects a delivery whose expected total leaves out the fee', async () => {
      const before = await orderTableCounts(migrator, a.tenantId);
      expect(
        await create(a, delivery([{ dish: a.pizza, quantity: 2 }], { expected_total_cents: 2400 })),
      ).toEqual({ ok: false, error: 'total_changed', total_cents: 2650 });
      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
    });

    // Nach `total_changed` ist nichts geschrieben; derselbe Schluessel mit der neu vorgelesenen Summe legt an.
    it('creates the order with the same key once the new total was read back', async () => {
      const dish = await seedDish(a, 1100, 'Calzone neu vorgelesen (erfunden)');
      await changePrice(a, dish, 1300);
      const key = `expected-total-${randomUUID()}`;

      expect(
        await create(a, pickup([{ dish }], { expected_total_cents: 1100, idempotency_key: key })),
      ).toMatchObject({ ok: false, error: 'total_changed' });

      const result = await create(
        a,
        pickup([{ dish }], { expected_total_cents: 1300, idempotency_key: key }),
      );
      expect(result).toMatchObject({ ok: true, status: 'received' });
      const orderId = createdOrderId(result);
      expect(await totalOf(a, orderId)).toBe(1300);
      expect((await eventsOf(a, orderId)).map((e) => e.type)).toEqual(['order.created']);
      expect(await ordersWithKey(a, key)).toBe(1);
    });

    it('does not use up an order number', async () => {
      const dish = await seedDish(a, 1100, 'Calzone Nummer (erfunden)');
      const first = await create(a, pickup([{ dish }], { expected_total_cents: 1100 }));
      expect(first).toMatchObject({ ok: true });
      expect(await create(a, pickup([{ dish }], { expected_total_cents: 1 }))).toMatchObject({
        ok: false,
        error: 'total_changed',
      });
      const next = await create(a, pickup([{ dish }], { expected_total_cents: 1100 }));
      if (!first.ok || !next.ok) throw new Error('createOrder lehnte ab');
      expect(Number(next.order_number)).toBe(Number(first.order_number) + 1);
    });
  });

  describe('the order of checks', () => {
    // Ein eigenes Restaurant mit abgeschlossenem Geschaeftstag, damit der Abschluss keinen anderen Fall sperrt.
    let dayClosed: QuoteFixture;

    beforeAll(async () => {
      dayClosed = await seedQuoteFixture(migrator, 'Erwartete Summe Tag zu');
      const closed = await withTenant(dayClosed.tenantId, (tx) =>
        closeBusinessDay(
          tx,
          { business_date: TUESDAY_DATE, role: 'owner', actor: OWNER, closed_by: OWNER_UUID },
          deps,
        ),
      );
      expect(closed).toMatchObject({ ok: true, changed: true });
    });

    interface PrecedenceCase {
      readonly label: string;
      readonly shop: () => QuoteFixture;
      readonly input: (f: QuoteFixture) => CreateOrderInput;
      readonly now: Date;
      readonly error: string;
    }

    // Erst Tagesabschluss, Rechnung und Urteil, dann der Vergleich (ADR 0070): deren Ablehnung bleibt die Ablehnung.
    it.each<PrecedenceCase>([
      {
        label: 'a closed business day',
        shop: () => dayClosed,
        input: (f) => pickup([{ dish: f.pizza }], { expected_total_cents: 1 }),
        now: TUESDAY_NOON_BERLIN,
        error: 'day_closed',
      },
      {
        label: 'a closed restaurant',
        shop: () => a,
        input: (f) => pickup([{ dish: f.pizza }], { expected_total_cents: 1 }),
        now: TUESDAY_BEFORE_OPEN_BERLIN,
        error: 'closed',
      },
      {
        label: 'an unavailable dish',
        shop: () => a,
        input: (f) => pickup([{ dish: f.soldOut }], { expected_total_cents: 1 }),
        now: TUESDAY_NOON_BERLIN,
        error: 'item_unavailable',
      },
      {
        label: 'an address outside the delivery area',
        shop: () => a,
        input: (f) =>
          delivery([{ dish: f.pizza, quantity: 2 }], {
            expected_total_cents: 1,
            postal_code: POSTAL.outside,
          }),
        now: TUESDAY_NOON_BERLIN,
        error: 'outside_delivery_area',
      },
      {
        label: 'a delivery below the minimum order',
        shop: () => a,
        input: (f) => delivery([{ dish: f.small }], { expected_total_cents: 1 }),
        now: TUESDAY_NOON_BERLIN,
        error: 'below_minimum_order',
      },
    ])('keeps the rejection for $label', async ({ shop, input, now, error }) => {
      const f = shop();
      const before = await orderTableCounts(migrator, f.tenantId);
      expect(await create(f, input(f), now)).toEqual({ ok: false, error });
      expect(await orderTableCounts(migrator, f.tenantId)).toEqual(before);
    });

    it.each([
      ['a negative amount', -1],
      ['a fraction of a cent', 12.5],
    ] as const)('rejects %s as invalid input and writes nothing', async (_label, amount) => {
      const before = await orderTableCounts(migrator, a.tenantId);
      expect(
        await create(a, pickup([{ dish: a.pizza }], { expected_total_cents: amount })),
      ).toEqual({ ok: false, error: 'invalid_input' });
      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
    });
  });

  describe('a replay with the same idempotency key', () => {
    it('returns the existing order after a price change instead of total_changed', async () => {
      const dish = await seedDish(a, 1100, 'Calzone Replay (erfunden)');
      const key = `expected-total-${randomUUID()}`;
      const first = await create(
        a,
        pickup([{ dish }], { expected_total_cents: 1100, idempotency_key: key }),
      );
      const orderId = createdOrderId(first);

      await changePrice(a, dish, 1300);
      const before = await orderTableCounts(migrator, a.tenantId);

      for (const expected of [1100, 1300]) {
        const replay = await create(
          a,
          pickup([{ dish }], { expected_total_cents: expected, idempotency_key: key }),
        );
        expect(replay).toEqual(first);
      }
      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
      expect(await totalOf(a, orderId)).toBe(1100);
      expect((await eventsOf(a, orderId)).map((e) => e.type)).toEqual(['order.created']);
    });
  });

  describe('without the field', () => {
    it('creates the order at the current price as before', async () => {
      const dish = await seedDish(a, 1100, 'Calzone ohne Erwartung (erfunden)');
      await changePrice(a, dish, 1300);
      const result = await create(a, pickup([{ dish }]));
      expect(result).toMatchObject({ ok: true });
      expect(await totalOf(a, createdOrderId(result))).toBe(1300);
    });
  });

  // Der zahlbare Betrag ist bei einem von Hand gesetzten Gesamtpreis der gesetzte (ADR 0048).
  describe('next to a total set by hand', () => {
    function staffPickup(extra: Extra & { readonly manual_total_cents: Cents }): CreateOrderInput {
      return {
        order_type: 'pickup',
        channel: 'manual',
        actor: STAFF,
        idempotency_key: `expected-total-${randomUUID()}`,
        items: itemsOf([{ dish: a.pizza }]),
        manual_total_cents: extra.manual_total_cents,
        ...expectedField(extra),
      };
    }

    it('creates the order when the expected total is the set total', async () => {
      const result = await create(
        a,
        staffPickup({ manual_total_cents: 1000, expected_total_cents: 1000 }),
      );
      expect(result).toMatchObject({ ok: true });
      expect(await totalOf(a, createdOrderId(result))).toBe(1000);
    });

    it('rejects with the set total when the expected total is the computed one', async () => {
      const before = await orderTableCounts(migrator, a.tenantId);
      expect(
        await create(a, staffPickup({ manual_total_cents: 1000, expected_total_cents: 1200 })),
      ).toEqual({ ok: false, error: 'total_changed', total_cents: 1000 });
      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
    });
  });

  describe('two tenants', () => {
    // Jedes Restaurant rechnet mit dem Preis seines eigenen Gerichts; die Bestellung des anderen sieht es nicht.
    it('computes the total with the prices of the own restaurant', async () => {
      const dishA = await seedDish(a, 1000, 'Lasagne A (erfunden)');
      const dishB = await seedDish(b, 1400, 'Lasagne B (erfunden)');
      const bBefore = await orderTableCounts(migrator, b.tenantId);

      const aBefore = await orderTableCounts(migrator, a.tenantId);
      expect(await create(a, pickup([{ dish: dishA }], { expected_total_cents: 1400 }))).toEqual({
        ok: false,
        error: 'total_changed',
        total_cents: 1000,
      });
      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(aBefore);

      const atA = await create(a, pickup([{ dish: dishA }], { expected_total_cents: 1000 }));
      expect(await totalOf(a, createdOrderId(atA))).toBe(1000);
      expect(await orderTableCounts(migrator, b.tenantId)).toEqual(bBefore);

      const atB = await create(b, pickup([{ dish: dishB }], { expected_total_cents: 1400 }));
      const orderOfB = createdOrderId(atB);
      expect(await totalOf(b, orderOfB)).toBe(1400);
      expect(await totalOf(a, orderOfB)).toBeUndefined();
    });

    // Fremd ist wie unbekannt; die Summe des fremden Gerichts wird nie verraten.
    it('rejects a dish of the other restaurant as not found, never as a changed total', async () => {
      const dishB = await seedDish(b, 1400, 'Risotto fremd (erfunden)');
      const aBefore = await orderTableCounts(migrator, a.tenantId);
      const bBefore = await orderTableCounts(migrator, b.tenantId);

      expect(await create(a, pickup([{ dish: dishB }], { expected_total_cents: 1 }))).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(aBefore);
      expect(await orderTableCounts(migrator, b.tenantId)).toEqual(bBefore);
    });

    // Das eigene Gericht mit einer Groesse oder einem Extra des anderen Restaurants: fremd ist wie unbekannt.
    it.each<{ readonly label: string; readonly line: () => Line }>([
      {
        label: 'a size of the other restaurant',
        line: () => ({ dish: { itemId: a.pizza.itemId, variantId: b.pizza.variantId } }),
      },
      {
        label: 'an extra of the other restaurant',
        line: () => ({ dish: a.pizza, option_ids: [b.pizzaOptions.basil] }),
      },
    ])(
      'rejects an own dish with $label as not found, never as a changed total',
      async ({ line }) => {
        const aBefore = await orderTableCounts(migrator, a.tenantId);
        const bBefore = await orderTableCounts(migrator, b.tenantId);

        expect(await create(a, pickup([line()], { expected_total_cents: 1 }))).toEqual({
          ok: false,
          error: 'not_found',
        });
        expect(await orderTableCounts(migrator, a.tenantId)).toEqual(aBefore);
        expect(await orderTableCounts(migrator, b.tenantId)).toEqual(bBefore);
      },
    );
  });
});
