import {
  createOrder,
  deleteExpiredOrderQuotes,
  discardConversationQuotes,
  setMenuItemAvailability,
  updateMenuItem,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { Cents, CreateOrderFromQuoteResult, CreateOrderResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedOrderableItem,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { orderTableCounts, seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';
import {
  createdFromQuote,
  deliveryDraft,
  minutesAfter,
  orderFromQuote,
  ordersWithKey,
  pickupDraft,
  QUOTE_CONTACT_NAME,
  QUOTE_CONTACT_PHONE,
  QUOTE_HOUSE_NUMBER,
  QUOTE_NOTE,
  QUOTE_STREET,
  quoteKey,
  saveQuote,
  savedQuote,
  storedQuote,
  TEN_MINUTES_MS,
} from './helpers/stored-quotes.js';

// Anlegen aus dem Angebot (ADR 0070 Punkt 3). Die Reihenfolge:
//  1. Gibt es zum Schluessel `quote:<id>` schon eine Bestellung, kommt sie zurueck, auch nach Ablauf oder Loeschen des
//     Angebots (Wiederholung nach 503).
//  2. Sonst `quote_unknown`, auch fuer ein Angebot eines anderen Gespraechs.
//  3. Sonst `quote_superseded` oder `quote_expired` (`now >= expires_at`).
//  4. Sonst `createOrder` mit dem Entwurf, dem Schluessel `quote:<id>` und der Summe des Angebots als erwarteter Summe;
//     `total_changed` und jede andere Ablehnung kommt unveraendert durch.
// Akteur und Kanal setzt der Aufrufer, der Kern verzweigt nicht danach. Als Laufzeitrolle, die Uhr hereingereicht.

const STAFF = 'user:0a11ce00-0000-4000-8000-000000000327';
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000328';
const PHONE_DIGITS = QUOTE_CONTACT_PHONE.replace(/\D/g, '');

interface EventRow {
  readonly type: string;
  readonly actor: string;
  readonly payload: Record<string, unknown>;
}

interface OrderRow {
  readonly channel: string;
  readonly total_cents: number;
  readonly idempotency_key: string;
  readonly order_type: string;
}

describe('createOrderFromQuote', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedQuoteFixture(migrator, 'Angebot anlegen (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  const at = (minutes: number): Date => minutesAfter(TUESDAY_NOON_BERLIN, minutes);

  async function savePizza(conversation: string, quantity = 1, now = TUESDAY_NOON_BERLIN) {
    return savedQuote(
      await saveQuote(a.tenantId, conversation, pickupDraft([{ dish: a.pizza, quantity }]), now),
    );
  }

  async function orderOf(orderId: string): Promise<OrderRow | undefined> {
    return runAsTenant(reader, a.tenantId, async () => {
      const res = await reader.query<OrderRow>(
        `select channel, total_cents::int as total_cents, idempotency_key, order_type from orders where id = $1`,
        [orderId],
      );
      return res.rows[0];
    });
  }

  async function eventsOf(orderId: string): Promise<readonly EventRow[]> {
    return runAsTenant(reader, a.tenantId, async () => {
      const res = await reader.query<EventRow>(
        `select type, actor, payload from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  async function customerOf(orderId: string) {
    return runAsTenant(reader, a.tenantId, async () => {
      const res = await reader.query<{
        contact_name: string | null;
        contact_phone: string | null;
        note: string | null;
        delivery_street: string | null;
        delivery_house_number: string | null;
      }>(
        `select contact_name, contact_phone, note, delivery_street, delivery_house_number
           from order_customer_details where order_id = $1`,
        [orderId],
      );
      return res.rows[0];
    });
  }

  async function quantitiesOf(orderId: string): Promise<readonly number[]> {
    return runAsTenant(reader, a.tenantId, async () => {
      const res = await reader.query<{ quantity: number }>(
        `select quantity from order_items where order_id = $1 order by position_no`,
        [orderId],
      );
      return res.rows.map((row) => row.quantity);
    });
  }

  async function changePrice(dish: OrderableItem, priceCents: Cents): Promise<void> {
    const result = await withTenant(a.tenantId, (tx) =>
      updateMenuItem(
        tx,
        {
          role: 'owner',
          actor: OWNER,
          item_id: dish.itemId,
          variant_prices: [{ variant_id: dish.variantId, price_cents: priceCents }],
        },
        fixedDeps(TUESDAY_NOON_BERLIN),
      ),
    );
    expect(result).toEqual({ ok: true, changed: true });
  }

  function seedDish(priceCents: Cents, name: string): Promise<OrderableItem> {
    return seedOrderableItem(migrator, a.tenantId, a.categoryId, { name, priceCents });
  }

  describe('a valid quote', () => {
    it('creates the order from the draft under the key quote:<id> with the total of the quote', async () => {
      const conversation = randomUUID();
      const quote = savedQuote(
        await saveQuote(
          a.tenantId,
          conversation,
          deliveryDraft([{ dish: a.pizza, quantity: 2 }]),
          TUESDAY_NOON_BERLIN,
        ),
      );

      const result = await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(2));
      expect(result).toEqual({
        ok: true,
        order_id: expect.any(String),
        order_number: expect.any(String),
        status: 'received',
      });
      const created = createdFromQuote(result);

      expect(await orderOf(created.order_id)).toEqual({
        channel: 'voice',
        total_cents: quote.total_cents,
        idempotency_key: quoteKey(quote.quote_id),
        order_type: 'delivery',
      });
      expect(await quantitiesOf(created.order_id)).toEqual([2]);
      expect(await customerOf(created.order_id)).toEqual({
        contact_name: QUOTE_CONTACT_NAME,
        contact_phone: QUOTE_CONTACT_PHONE,
        note: QUOTE_NOTE,
        delivery_street: QUOTE_STREET,
        delivery_house_number: QUOTE_HOUSE_NUMBER,
      });
      const events = await eventsOf(created.order_id);
      expect(events.map((event) => [event.type, event.actor])).toEqual([
        ['order.created', 'voice'],
      ]);
    });

    // Der Kern verzweigt nicht nach Kanal (Regel 3): Akteur und Kanal kommen vom Aufrufer, nie aus dem Angebot.
    it('takes actor and channel from the caller', async () => {
      const conversation = randomUUID();
      const quote = await savePizza(conversation);
      const created = createdFromQuote(
        await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(1), {
          actor: STAFF,
          channel: 'manual',
        }),
      );
      expect(await orderOf(created.order_id)).toMatchObject({ channel: 'manual' });
      expect((await eventsOf(created.order_id)).map((event) => event.actor)).toEqual([STAFF]);
    });

    it('order.created carries no name, address, note or phone number of the draft', async () => {
      const conversation = randomUUID();
      const quote = savedQuote(
        await saveQuote(
          a.tenantId,
          conversation,
          deliveryDraft([{ dish: a.pizza, quantity: 2 }]),
          TUESDAY_NOON_BERLIN,
        ),
      );
      const created = createdFromQuote(
        await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(1)),
      );
      const written = JSON.stringify(await eventsOf(created.order_id));
      for (const personal of [
        QUOTE_CONTACT_NAME,
        QUOTE_CONTACT_PHONE,
        PHONE_DIGITS,
        QUOTE_STREET,
        QUOTE_NOTE,
        conversation,
      ]) {
        expect(written).not.toContain(personal);
      }
    });

    it('creates the order one millisecond before the quote expires', async () => {
      const conversation = randomUUID();
      const quote = await savePizza(conversation);
      const justBefore = new Date(TUESDAY_NOON_BERLIN.getTime() + TEN_MINUTES_MS - 1);
      expect(
        await orderFromQuote(a.tenantId, quote.quote_id, conversation, justBefore),
      ).toMatchObject({ ok: true });
    });
  });

  describe('a quote that is not valid', () => {
    async function expectNothingWritten(
      run: () => Promise<CreateOrderFromQuoteResult>,
      expected: CreateOrderFromQuoteResult,
    ): Promise<void> {
      const before = await orderTableCounts(migrator, a.tenantId);
      expect(await run()).toEqual(expected);
      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
    }

    it('is quote_unknown for a number that was never given', async () => {
      await expectNothingWritten(
        () => orderFromQuote(a.tenantId, randomUUID(), randomUUID(), at(1)),
        { ok: false, error: 'quote_unknown' },
      );
    });

    it('is quote_unknown for a quote of another conversation in the same restaurant, and the quote stays valid', async () => {
      const conversation = randomUUID();
      const quote = await savePizza(conversation);
      await expectNothingWritten(
        () => orderFromQuote(a.tenantId, quote.quote_id, randomUUID(), at(1)),
        { ok: false, error: 'quote_unknown' },
      );
      expect(await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(2))).toMatchObject({
        ok: true,
      });
    });

    // Gewollt (ADR 0070 Punkt 3): Die Wiederholung sucht zuerst die Bestellung zum Schluessel `quote:<Nummer>`, vor jeder
    // Pruefung des Angebots. Wer die zufaellige Nummer kennt, bekommt dieselbe Bestellung zurueck, auch aus einem
    // anderen Gespraech; angelegt wird nichts.
    it('returns the order already created from the quote to a repeat from another conversation, as intended, and creates nothing', async () => {
      const conversation = randomUUID();
      const quote = await savePizza(conversation);
      const created = createdFromQuote(
        await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(1)),
      );
      const before = await orderTableCounts(migrator, a.tenantId);

      const repeated = await orderFromQuote(a.tenantId, quote.quote_id, randomUUID(), at(2));

      expect(createdFromQuote(repeated).order_id).toBe(created.order_id);
      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
      expect(await ordersWithKey(reader, a.tenantId, quoteKey(quote.quote_id))).toBe(1);
    });

    it('is quote_superseded for an earlier quote of the conversation; the latest creates the order', async () => {
      const conversation = randomUUID();
      const earlier = await savePizza(conversation, 1);
      const latest = await savePizza(conversation, 2, at(1));

      await expectNothingWritten(
        () => orderFromQuote(a.tenantId, earlier.quote_id, conversation, at(2)),
        { ok: false, error: 'quote_superseded' },
      );
      const created = createdFromQuote(
        await orderFromQuote(a.tenantId, latest.quote_id, conversation, at(2)),
      );
      expect(await quantitiesOf(created.order_id)).toEqual([2]);
    });

    it('keeps the quote of another conversation valid when this conversation gets a new one', async () => {
      const conversation = randomUUID();
      const other = randomUUID();
      await savePizza(conversation);
      const ofOther = await savePizza(other, 1, at(1));
      await savePizza(conversation, 3, at(2));
      expect(await orderFromQuote(a.tenantId, ofOther.quote_id, other, at(3))).toMatchObject({
        ok: true,
      });
    });

    it('is quote_expired exactly when the quote expires', async () => {
      const conversation = randomUUID();
      const quote = await savePizza(conversation);
      await expectNothingWritten(
        () => orderFromQuote(a.tenantId, quote.quote_id, conversation, at(10)),
        { ok: false, error: 'quote_expired' },
      );
    });

    it('is quote_expired after the quote expired', async () => {
      const conversation = randomUUID();
      const quote = await savePizza(conversation);
      await expectNothingWritten(
        () => orderFromQuote(a.tenantId, quote.quote_id, conversation, at(25)),
        { ok: false, error: 'quote_expired' },
      );
    });

    it('is quote_superseded for a quote that is both superseded and expired', async () => {
      const conversation = randomUUID();
      const earlier = await savePizza(conversation);
      await savePizza(conversation, 2, at(5));
      await expectNothingWritten(
        () => orderFromQuote(a.tenantId, earlier.quote_id, conversation, at(12)),
        { ok: false, error: 'quote_superseded' },
      );
    });

    it('is quote_unknown after the conversation discarded its quotes', async () => {
      const conversation = randomUUID();
      const quote = await savePizza(conversation);
      await withTenant(a.tenantId, (tx) =>
        discardConversationQuotes(tx, { conversation_ref: conversation }),
      );
      await expectNothingWritten(
        () => orderFromQuote(a.tenantId, quote.quote_id, conversation, at(1)),
        { ok: false, error: 'quote_unknown' },
      );
    });

    it('rejects a malformed quote number as invalid input', async () => {
      await expectNothingWritten(
        () => orderFromQuote(a.tenantId, 'angebot-1', randomUUID(), at(1)),
        { ok: false, error: 'invalid_input' },
      );
    });
  });

  describe('the same quote again', () => {
    it('twice in a row gives one order with the same number and one order.created', async () => {
      const conversation = randomUUID();
      const quote = await savePizza(conversation);
      const first = await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(1));
      const second = await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(1));
      const created = createdFromQuote(first);

      expect(second).toEqual(first);
      expect(await ordersWithKey(reader, a.tenantId, quoteKey(quote.quote_id))).toBe(1);
      expect((await eventsOf(created.order_id)).map((event) => event.type)).toEqual([
        'order.created',
      ]);
    });

    it('after the quote expired returns the existing order', async () => {
      const conversation = randomUUID();
      const quote = await savePizza(conversation);
      const first = await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(9));
      createdFromQuote(first);

      const before = await orderTableCounts(migrator, a.tenantId);
      expect(await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(30))).toEqual(first);
      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
    });

    it('after the cleanup deleted the quote returns the existing order', async () => {
      const conversation = randomUUID();
      const quote = await savePizza(conversation);
      const first = await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(1));
      createdFromQuote(first);

      await withTenant(a.tenantId, (tx) => deleteExpiredOrderQuotes(tx, { now: () => at(30) }));
      expect(await storedQuote(reader, a.tenantId, quote.quote_id)).toBeUndefined();

      expect(await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(30))).toEqual(first);
      expect(await ordersWithKey(reader, a.tenantId, quoteKey(quote.quote_id))).toBe(1);
    });

    it('after the conversation discarded its quotes returns the existing order', async () => {
      const conversation = randomUUID();
      const quote = await savePizza(conversation);
      const first = await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(1));
      createdFromQuote(first);

      await withTenant(a.tenantId, (tx) =>
        discardConversationQuotes(tx, { conversation_ref: conversation }),
      );
      expect(await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(2))).toEqual(first);
    });

    it('after a newer quote of the conversation returns the existing order', async () => {
      const conversation = randomUUID();
      const quote = await savePizza(conversation);
      const first = await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(1));
      createdFromQuote(first);

      await savePizza(conversation, 2, at(2));
      expect(await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(3))).toEqual(first);
    });

    it('after a price change returns the existing order with its frozen total', async () => {
      const dish = await seedDish(1100, 'Calzone Angebot Wiederholung (erfunden)');
      const conversation = randomUUID();
      const quote = savedQuote(
        await saveQuote(a.tenantId, conversation, pickupDraft([{ dish }]), TUESDAY_NOON_BERLIN),
      );
      const first = await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(1));
      const created = createdFromQuote(first);

      await changePrice(dish, 1300);
      expect(await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(2))).toEqual(first);
      expect(await orderOf(created.order_id)).toMatchObject({ total_cents: 1100 });
    });
  });

  describe('the menu changed between quote and yes', () => {
    // Legt eine Bestellung aus einem frischen Angebot an und nennt ihre Nummer.
    async function probeOrderNumber(): Promise<number> {
      const conversation = randomUUID();
      const quote = await savePizza(conversation);
      const created = createdFromQuote(
        await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(1)),
      );
      return Number(created.order_number);
    }

    async function quoteForNewDish(name: string, conversation: string) {
      const dish = await seedDish(1100, name);
      const quote = savedQuote(
        await saveQuote(a.tenantId, conversation, pickupDraft([{ dish }]), TUESDAY_NOON_BERLIN),
      );
      expect(quote.total_cents).toBe(1100);
      return { dish, quote };
    }

    it('is total_changed with the new total when the price rose; nothing is created and no number used', async () => {
      const conversation = randomUUID();
      const { dish, quote } = await quoteForNewDish(
        'Calzone Angebot teurer (erfunden)',
        conversation,
      );
      await changePrice(dish, 1300);

      const numberBefore = await probeOrderNumber();
      const before = await orderTableCounts(migrator, a.tenantId);
      expect(await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(2))).toEqual({
        ok: false,
        error: 'total_changed',
        total_cents: 1300,
      });
      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
      expect(await ordersWithKey(reader, a.tenantId, quoteKey(quote.quote_id))).toBe(0);
      expect(await probeOrderNumber()).toBe(numberBefore + 1);
    });

    it('is total_changed with the new total when the price fell', async () => {
      const conversation = randomUUID();
      const { dish, quote } = await quoteForNewDish(
        'Calzone Angebot billiger (erfunden)',
        conversation,
      );
      await changePrice(dish, 900);
      const before = await orderTableCounts(migrator, a.tenantId);
      expect(await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(2))).toEqual({
        ok: false,
        error: 'total_changed',
        total_cents: 900,
      });
      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
    });

    // `total_changed` heisst: neues Angebot, neue Zusammenfassung, neues Ja (ADR 0070 Punkt 3).
    it('a new quote with the new total creates the order; the old quote is superseded', async () => {
      const conversation = randomUUID();
      const { dish, quote: old } = await quoteForNewDish(
        'Calzone Angebot neu vorgelesen (erfunden)',
        conversation,
      );
      await changePrice(dish, 1300);
      expect(await orderFromQuote(a.tenantId, old.quote_id, conversation, at(2))).toMatchObject({
        ok: false,
        error: 'total_changed',
      });

      const renewed = savedQuote(
        await saveQuote(a.tenantId, conversation, pickupDraft([{ dish }]), at(3)),
      );
      expect(renewed.total_cents).toBe(1300);
      expect(await orderFromQuote(a.tenantId, old.quote_id, conversation, at(4))).toEqual({
        ok: false,
        error: 'quote_superseded',
      });
      const created = createdFromQuote(
        await orderFromQuote(a.tenantId, renewed.quote_id, conversation, at(4)),
      );
      expect(await orderOf(created.order_id)).toMatchObject({
        total_cents: 1300,
        idempotency_key: quoteKey(renewed.quote_id),
      });
    });

    it('passes on the rejection of createOrder when the dish became unavailable', async () => {
      const conversation = randomUUID();
      const { dish, quote } = await quoteForNewDish('Calzone Angebot aus (erfunden)', conversation);
      const switched = await withTenant(a.tenantId, (tx) =>
        setMenuItemAvailability(
          tx,
          { item_id: dish.itemId, available: false, role: 'annahme', actor: STAFF },
          fixedDeps(TUESDAY_NOON_BERLIN),
        ),
      );
      expect(switched).toEqual({ ok: true, changed: true });

      const before = await orderTableCounts(migrator, a.tenantId);
      expect(await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(2))).toEqual({
        ok: false,
        error: 'item_unavailable',
      });
      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
    });
  });

  // Der Schluessel `quote:<id>` ist reserviert: Ein direkter Aufruf von `createOrder` kann ihn nicht vorab belegen, die
  // Anlage aus dem Angebot legt danach genau eine Bestellung an.
  it('creates exactly one order after a direct createOrder under the key quote:<id> was rejected', async () => {
    const conversation = randomUUID();
    const quote = await savePizza(conversation);
    const direct = await withTenant<CreateOrderResult>(a.tenantId, (tx) =>
      createOrder(
        tx,
        {
          ...pickupDraft([{ dish: a.pizza }]),
          actor: 'voice',
          channel: 'voice',
          idempotency_key: quoteKey(quote.quote_id),
        },
        fixedDeps(TUESDAY_NOON_BERLIN),
      ),
    );
    expect(direct).toEqual({ ok: false, error: 'invalid_input' });
    expect(await ordersWithKey(reader, a.tenantId, quoteKey(quote.quote_id))).toBe(0);

    createdFromQuote(await orderFromQuote(a.tenantId, quote.quote_id, conversation, at(1)));
    expect(await ordersWithKey(reader, a.tenantId, quoteKey(quote.quote_id))).toBe(1);
  });
});
