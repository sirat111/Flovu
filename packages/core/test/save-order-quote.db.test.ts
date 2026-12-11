import { createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { CreateOrderResult, SavedQuoteDraft } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  seedDailyPriceOffer,
  seedIngredient,
  seedOfferItem,
  seedOrderableItem,
  type DbClient,
} from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  orderTableCounts,
  POSTAL,
  seedQuoteFixture,
  TUESDAY_BEFORE_OPEN_BERLIN,
  type QuoteFixture,
} from './helpers/quote-fixture.js';
import {
  deliveryDraft,
  minutesAfter,
  pickupDraft,
  QUOTE_CONTACT_PHONE,
  QUOTE_STREET,
  saveQuote,
  savedQuote,
  storedQuote,
  storedQuotes,
} from './helpers/stored-quotes.js';

// Angebot ablegen (ADR 0070 Punkt 2): `saveOrderQuote` rechnet mit derselben Rechnung und demselben Urteil wie
// `createOrder`, die Summe kommt nie vom Aufrufer. Ein Angebot entsteht nur bei angenommenem Urteil; eine Ablehnung
// kommt typisiert zurueck, und keine neue Zeile entsteht (was sie mit aelteren Angeboten macht, pruefen
// `save-order-quote-rejected.db.test.ts`). Gueltig zehn Minuten ab der hereingereichten Uhr. Ein neues
// Angebot macht die aelteren desselben Gespraechs ungueltig. Das Ablegen schreibt nie in `order_events` und legt keine
// Bestellung an. Als Laufzeitrolle gegen echtes PostgreSQL, erfundene Daten.

const NOON_ISO = '2026-10-06T10:00:00.000Z';
const NOON_PLUS_TEN_ISO = '2026-10-06T10:10:00.000Z';
const TUESDAY = 2;

describe('saveOrderQuote', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedQuoteFixture(migrator, 'Angebot ablegen (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  function quoteCount(f: QuoteFixture): Promise<number> {
    return storedQuotes(reader, f.tenantId).then((quotes) => quotes.length);
  }

  describe('an accepted verdict becomes a quote', () => {
    it('saves a pickup with the payable total, the lines and an expiry ten minutes after now', async () => {
      const conversation = randomUUID();
      const result = await saveQuote(
        a.tenantId,
        conversation,
        pickupDraft([{ dish: a.pizza, quantity: 2 }]),
        TUESDAY_NOON_BERLIN,
      );

      expect(result).toEqual({
        ok: true,
        quote_id: expect.any(String),
        expires_at: NOON_PLUS_TEN_ISO,
        order_type: 'pickup',
        lines: [
          {
            item_index: 0,
            item_name: 'Pizza Testfall (erfunden)',
            variant_name: 'gross',
            quantity: 2,
            line_total_cents: 2400,
            choice_names: [],
            option_names: [],
            removed_names: [],
          },
        ],
        subtotal_cents: 2400,
        delivery_fee_cents: null,
        total_cents: 2400,
        // Die Abholzeit des Restaurants, Standard der Tabelle.
        promised_minutes: 20,
      });

      const quote = savedQuote(result);
      expect(await storedQuote(reader, a.tenantId, quote.quote_id)).toMatchObject({
        conversation_ref: conversation,
        total_cents: 2400,
        created_at: NOON_ISO,
        expires_at: NOON_PLUS_TEN_ISO,
        superseded_at: null,
      });
    });

    // Zwei Pizzen 2400 und die Gebuehr der Zone Mitte 250.
    it('includes the delivery fee in the total of a delivery', async () => {
      const result = await saveQuote(
        a.tenantId,
        randomUUID(),
        deliveryDraft([{ dish: a.pizza, quantity: 2 }]),
        TUESDAY_NOON_BERLIN,
      );
      expect(result).toMatchObject({
        ok: true,
        order_type: 'delivery',
        subtotal_cents: 2400,
        delivery_fee_cents: 250,
        total_cents: 2650,
      });
    });

    // Pizza 1200 mit Basilikum 50.
    it('includes the surcharges of extras', async () => {
      const result = await saveQuote(
        a.tenantId,
        randomUUID(),
        pickupDraft([{ dish: a.pizza, option_ids: [a.pizzaOptions.basil] }]),
        TUESDAY_NOON_BERLIN,
      );
      expect(result).toMatchObject({ ok: true, total_cents: 1250 });
    });

    // Pizza 1200 mit Basilikum 50 und Ananas 100, ohne Kapern 30. Die Zeile nennt Extras und Zutaten mit dem Namen
    // ihres eingefrorenen Stands zum Vorlesen; der abgelegte Entwurf haelt nur ihre IDs.
    it('names the extras and removed ingredients of a line and keeps their IDs in the draft', async () => {
      const capers = await seedIngredient(migrator, a.tenantId, a.pizza.itemId, {
        name: 'Kapern (erfunden)',
        creditCents: 30,
      });
      const { basil, pineapple } = a.pizzaOptions;
      const result = await saveQuote(
        a.tenantId,
        randomUUID(),
        pickupDraft([
          { dish: a.pizza, option_ids: [pineapple, basil], removed_ingredient_ids: [capers] },
        ]),
        TUESDAY_NOON_BERLIN,
      );
      expect(result).toMatchObject({
        ok: true,
        lines: [
          {
            line_total_cents: 1200 + 50 + 100 - 30,
            choice_names: [],
            option_names: ['Basilikum (erfunden)', 'Ananas (erfunden)'],
            removed_names: ['Kapern (erfunden)'],
          },
        ],
        total_cents: 1320,
      });
      const quote = savedQuote(result);
      const stored = await storedQuote(reader, a.tenantId, quote.quote_id);
      expect(stored?.draft).toMatchObject({
        items: [{ option_ids: [pineapple, basil], removed_ingredient_ids: [capers] }],
      });
    });

    // Zwei zu 800 statt 1000 und die Gebuehr 250: dieselbe Summe, die `createOrder` fuer denselben Entwurf zahlt.
    it('is the total createOrder charges for the same draft, after a daily price', async () => {
      const dish = await seedOrderableItem(migrator, a.tenantId, a.categoryId, {
        name: 'Pasta Angebot ablegen (erfunden)',
        priceCents: 1000,
      });
      const offerId = await seedDailyPriceOffer(migrator, a.tenantId, {
        name: 'Dienstagspasta ablegen (erfunden)',
        priceCents: 800,
        weekdays: [TUESDAY],
      });
      await seedOfferItem(migrator, a.tenantId, { offerId, itemId: dish.itemId });
      const draft = deliveryDraft([{ dish, quantity: 2 }]);

      const quote = savedQuote(
        await saveQuote(a.tenantId, randomUUID(), draft, TUESDAY_NOON_BERLIN),
      );
      expect(quote.total_cents).toBe(1850);

      const created = await withTenant<CreateOrderResult>(a.tenantId, (tx) =>
        createOrder(
          tx,
          {
            ...draft,
            actor: 'voice',
            channel: 'voice',
            idempotency_key: `save-quote-compare-${randomUUID()}`,
            expected_total_cents: quote.total_cents,
          },
          fixedDeps(TUESDAY_NOON_BERLIN),
        ),
      );
      expect(created).toMatchObject({ ok: true });
    });

    it('stores the draft as given; name, address and phone stay in the quote table', async () => {
      const draft = deliveryDraft([{ dish: a.pizza, quantity: 2 }]);
      const quote = savedQuote(
        await saveQuote(a.tenantId, randomUUID(), draft, TUESDAY_NOON_BERLIN),
      );
      const stored = await storedQuote(reader, a.tenantId, quote.quote_id);
      expect(stored?.draft).toEqual(draft);
      expect(JSON.stringify(quote)).not.toContain(QUOTE_CONTACT_PHONE);
      expect(JSON.stringify(quote)).not.toContain(QUOTE_STREET);
    });

    it('writes no order, no order number and no event', async () => {
      const before = await orderTableCounts(migrator, a.tenantId);
      savedQuote(
        await saveQuote(
          a.tenantId,
          randomUUID(),
          deliveryDraft([{ dish: a.pizza, quantity: 2 }]),
          TUESDAY_NOON_BERLIN,
        ),
      );
      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
    });

    it('gives each quote its own number', async () => {
      const conversation = randomUUID();
      const first = savedQuote(
        await saveQuote(
          a.tenantId,
          conversation,
          pickupDraft([{ dish: a.pizza }]),
          TUESDAY_NOON_BERLIN,
        ),
      );
      const second = savedQuote(
        await saveQuote(
          a.tenantId,
          conversation,
          pickupDraft([{ dish: a.pizza }]),
          TUESDAY_NOON_BERLIN,
        ),
      );
      expect(second.quote_id).not.toBe(first.quote_id);
    });
  });

  describe('only the latest quote of a conversation counts', () => {
    it('supersedes the earlier quotes of the conversation at the time of the new one', async () => {
      const conversation = randomUUID();
      const other = randomUUID();
      const first = savedQuote(
        await saveQuote(
          a.tenantId,
          conversation,
          pickupDraft([{ dish: a.pizza }]),
          TUESDAY_NOON_BERLIN,
        ),
      );
      const second = savedQuote(
        await saveQuote(
          a.tenantId,
          conversation,
          pickupDraft([{ dish: a.drink }]),
          minutesAfter(TUESDAY_NOON_BERLIN, 1),
        ),
      );
      const ofOther = savedQuote(
        await saveQuote(
          a.tenantId,
          other,
          pickupDraft([{ dish: a.pizza }]),
          minutesAfter(TUESDAY_NOON_BERLIN, 1),
        ),
      );
      const third = savedQuote(
        await saveQuote(
          a.tenantId,
          conversation,
          pickupDraft([{ dish: a.pizza, quantity: 3 }]),
          minutesAfter(TUESDAY_NOON_BERLIN, 2),
        ),
      );

      expect(await storedQuote(reader, a.tenantId, first.quote_id)).toMatchObject({
        superseded_at: '2026-10-06T10:01:00.000Z',
      });
      expect(await storedQuote(reader, a.tenantId, second.quote_id)).toMatchObject({
        superseded_at: '2026-10-06T10:02:00.000Z',
      });
      expect(await storedQuote(reader, a.tenantId, third.quote_id)).toMatchObject({
        superseded_at: null,
        expires_at: '2026-10-06T10:12:00.000Z',
      });
      expect(await storedQuote(reader, a.tenantId, ofOther.quote_id)).toMatchObject({
        superseded_at: null,
      });
    });
  });

  describe('a rejected verdict saves nothing', () => {
    interface RejectionCase {
      readonly label: string;
      readonly draft: (f: QuoteFixture) => SavedQuoteDraft;
      readonly now: Date;
      readonly error: string;
    }

    it.each<RejectionCase>([
      {
        label: 'an address outside the delivery area',
        draft: (f) => deliveryDraft([{ dish: f.pizza, quantity: 2 }], POSTAL.outside),
        now: TUESDAY_NOON_BERLIN,
        error: 'outside_delivery_area',
      },
      {
        label: 'a zone without delivery fee',
        draft: (f) => deliveryDraft([{ dish: f.pizza, quantity: 2 }], POSTAL.noFee),
        now: TUESDAY_NOON_BERLIN,
        error: 'delivery_unavailable',
      },
      {
        label: 'an unavailable dish',
        draft: (f) => pickupDraft([{ dish: f.soldOut }]),
        now: TUESDAY_NOON_BERLIN,
        error: 'item_unavailable',
      },
      {
        label: 'an unknown dish',
        draft: () => pickupDraft([{ dish: { itemId: randomUUID(), variantId: randomUUID() } }]),
        now: TUESDAY_NOON_BERLIN,
        error: 'not_found',
      },
      {
        label: 'a delivery below the minimum order',
        draft: (f) => deliveryDraft([{ dish: f.small }]),
        now: TUESDAY_NOON_BERLIN,
        error: 'below_minimum_order',
      },
      {
        label: 'a closed restaurant',
        draft: (f) => pickupDraft([{ dish: f.pizza }]),
        now: TUESDAY_BEFORE_OPEN_BERLIN,
        error: 'closed',
      },
      {
        label: 'an extra without a surcharge for the size',
        draft: (f) => pickupDraft([{ dish: f.priceless, option_ids: [f.pricelessOption] }]),
        now: TUESDAY_NOON_BERLIN,
        error: 'price_missing',
      },
    ])('returns the reason for $label and stores no quote', async ({ draft, now, error }) => {
      const quotesBefore = await quoteCount(a);
      const ordersBefore = await orderTableCounts(migrator, a.tenantId);

      expect(await saveQuote(a.tenantId, randomUUID(), draft(a), now)).toEqual({
        ok: false,
        error,
      });

      expect(await quoteCount(a)).toBe(quotesBefore);
      expect(await orderTableCounts(migrator, a.tenantId)).toEqual(ordersBefore);
    });

    // Die Ausnahmen einer Person gibt nie die Telefon-KI (ADR 0040, Nachtrag 2026-11-04; ADR 0048).
    it.each<{ readonly label: string; readonly draft: (f: QuoteFixture) => unknown }>([
      { label: 'no positions', draft: () => ({ order_type: 'pickup', items: [] }) },
      {
        label: 'a total set by hand',
        draft: (f) => ({ ...pickupDraft([{ dish: f.pizza }]), manual_total_cents: 1000 }),
      },
      {
        label: 'a delivery address without street',
        draft: (f) => ({
          ...deliveryDraft([{ dish: f.pizza, quantity: 2 }]),
          delivery_address: { house_number: '1', postal_code: POSTAL.centre },
        }),
      },
      {
        label: 'a total from the caller',
        draft: (f) => ({ ...pickupDraft([{ dish: f.pizza }]), total_cents: 1 }),
      },
    ])('rejects a draft of the voice agent with $label as invalid input', async ({ draft }) => {
      const quotesBefore = await quoteCount(a);
      // Absichtlich ausserhalb des Typs: geprueft wird die Grenze am Befehlseingang.
      const unchecked = draft(a) as SavedQuoteDraft;
      expect(await saveQuote(a.tenantId, randomUUID(), unchecked, TUESDAY_NOON_BERLIN)).toEqual({
        ok: false,
        error: 'invalid_input',
      });
      expect(await quoteCount(a)).toBe(quotesBefore);
    });

    it('rejects a phone number as the conversation and stores nothing', async () => {
      const quotesBefore = await quoteCount(a);
      expect(
        await saveQuote(
          a.tenantId,
          QUOTE_CONTACT_PHONE,
          pickupDraft([{ dish: a.pizza }]),
          TUESDAY_NOON_BERLIN,
        ),
      ).toEqual({ ok: false, error: 'invalid_input' });
      expect(await quoteCount(a)).toBe(quotesBefore);
    });
  });
});
