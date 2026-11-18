import { includedTax, quoteOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  POSTAL,
  seedQuoteFixture,
  TUESDAY_BEFORE_OPEN_BERLIN,
  ZONE_CENTRE_NAME,
  ZONE_EDGE_NAME,
  type QuoteFixture,
} from './helpers/quote-fixture.js';

// Die Rechnung einer Bestellung, nur lesend: Lieferteil und Warenteil werden beide ausgewertet, auch
// wenn eine Seite scheitert, damit die Annahme alle Angaben auf einmal sieht. Eine Summe (`charge`)
// gibt es nur, wenn sie vollstaendig ist; Fehlbetrag zum Mindestbestellwert nur bei bekannter Zone;
// ob die Obergrenzen ueberschritten sind, meldet die Rechnung selbst. Ohne Ort wird nur der Warenteil
// ausgewertet: Die Zone wird nie bestimmt, die Gebuehr nie geraten (ADR 0040, Nachtrag 2026-11-03).

const TZ = 'Europe/Berlin';

describe('quoteOrder — delivery and goods are both evaluated', () => {
  let migrator: DbClient;
  let f: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    f = await seedQuoteFixture(migrator, 'Rechnung');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  type Draft = Parameters<typeof quoteOrder>[1];

  function quote(draft: Draft, now: Date = TUESDAY_NOON_BERLIN) {
    return withTenant(f.tenantId, (tx) => quoteOrder(tx, draft, TZ, now, '04:00'));
  }

  function delivery(postalCode: string, items: Draft['items']): Draft {
    return { order_type: 'delivery', items, delivery_address: { postal_code: postalCode } };
  }

  const pizzaOnce = () => ({ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 1 });

  it('returns zone, name, fee, minimum and delivery time of a known zone', async () => {
    const q = await quote(delivery(POSTAL.centre, [pizzaOnce()]));
    expect(q).toMatchObject({
      order_type: 'delivery',
      delivery: {
        ok: true,
        terms: {
          zone_id: f.zoneCentre,
          zone_name: ZONE_CENTRE_NAME,
          delivery_fee_cents: 250,
          min_order_cents: 1500,
          delivery_time_minutes: 35,
        },
      },
    });
  });

  it('keeps a missing delivery time as null without rejecting the delivery', async () => {
    const q = await quote(delivery(POSTAL.edge, [pizzaOnce()]));
    expect(q).toMatchObject({
      delivery: {
        ok: true,
        terms: {
          zone_id: f.zoneEdge,
          zone_name: ZONE_EDGE_NAME,
          delivery_fee_cents: 400,
          min_order_cents: 2000,
          delivery_time_minutes: null,
        },
      },
    });
  });

  it('still prices the goods but gives no charge when the address is outside every zone', async () => {
    const q = await quote(delivery(POSTAL.outside, [pizzaOnce()]));
    expect(q).toMatchObject({
      delivery: { ok: false, error: 'outside_delivery_area' },
      goods: { ok: true, subtotal_cents: 1200 },
      charge: null,
    });
    expect(q).not.toHaveProperty('delivery.terms');
  });

  it('still prices the goods when the zone has no delivery fee', async () => {
    const q = await quote(delivery(POSTAL.noFee, [pizzaOnce()]));
    expect(q).toMatchObject({
      delivery: { ok: false, error: 'delivery_unavailable' },
      goods: { ok: true, subtotal_cents: 1200 },
      charge: null,
    });
  });

  it('still prices the goods when the restaurant is closed', async () => {
    const q = await quote(delivery(POSTAL.centre, [pizzaOnce()]), TUESDAY_BEFORE_OPEN_BERLIN);
    expect(q).toMatchObject({
      open: false,
      reopens_at: '2026-10-06T09:00:00.000Z',
      goods: { ok: true, subtotal_cents: 1200 },
      charge: null,
    });
    expect(q).not.toHaveProperty('delivery');
  });

  it('still returns zone and fee when a position is rejected', async () => {
    const q = await quote(
      delivery(POSTAL.centre, [
        pizzaOnce(),
        { item_id: f.soldOut.itemId, variant_id: f.soldOut.variantId, quantity: 1 },
      ]),
    );
    expect(q).toEqual({
      open: true,
      order_type: 'delivery',
      delivery: {
        ok: true,
        terms: {
          zone_id: f.zoneCentre,
          zone_name: ZONE_CENTRE_NAME,
          delivery_fee_cents: 250,
          min_order_cents: 1500,
          delivery_time_minutes: 35,
        },
      },
      goods: { ok: false, error: 'item_unavailable', item_index: 1 },
      charge: null,
    });
  });

  it('names the first rejected position when several are rejected', async () => {
    const q = await quote(
      delivery(POSTAL.centre, [
        pizzaOnce(),
        {
          item_id: f.priceless.itemId,
          variant_id: f.priceless.variantId,
          quantity: 1,
          option_ids: [f.pricelessOption],
        },
        { item_id: f.soldOut.itemId, variant_id: f.soldOut.variantId, quantity: 1 },
      ]),
    );
    expect(q).toMatchObject({
      goods: { ok: false, error: 'price_missing', item_index: 1 },
      charge: null,
    });
  });

  it('reports an unknown position of a pickup as not_found at its index, without a charge', async () => {
    const q = await quote({
      order_type: 'pickup',
      items: [{ item_id: f.pizza.itemId, variant_id: f.drink.variantId, quantity: 1 }, pizzaOnce()],
    });
    expect(q).toEqual({
      open: true,
      order_type: 'pickup',
      goods: { ok: false, error: 'not_found', item_index: 0 },
      charge: null,
    });
  });

  it('returns the shortfall to the minimum order value, measured without the fee', async () => {
    const q = await quote(
      delivery(POSTAL.centre, [
        { item_id: f.small.itemId, variant_id: f.small.variantId, quantity: 1 },
      ]),
    );
    expect(q).toMatchObject({
      delivery: { ok: true },
      goods: { ok: true, subtotal_cents: 795 },
      charge: {
        minimum_order_shortfall_cents: 705,
        computed_total_cents: 795 + 250,
        exceeds_limits: false,
      },
    });
  });

  it('returns a shortfall of zero when the goods value meets the minimum exactly', async () => {
    // 1200 + 50 + 100 + 150 = 1500, genau der Mindestbestellwert der Zone Mitte.
    const q = await quote(
      delivery(POSTAL.centre, [
        {
          item_id: f.pizza.itemId,
          variant_id: f.pizza.variantId,
          quantity: 1,
          option_ids: [f.pizzaOptions.pineapple, f.pizzaOptions.basil, f.pizzaOptions.onion],
        },
      ]),
    );
    expect(q).toMatchObject({
      goods: { ok: true, subtotal_cents: 1500 },
      charge: { minimum_order_shortfall_cents: 0 },
    });
  });

  it('prices lines with surcharges, included tax and extras in snapshot order', async () => {
    const q = await quote({
      order_type: 'takeaway',
      items: [
        {
          item_id: f.pizza.itemId,
          variant_id: f.pizza.variantId,
          quantity: 2,
          option_ids: [f.pizzaOptions.onion, f.pizzaOptions.basil, f.pizzaOptions.pineapple],
        },
        { item_id: f.drink.itemId, variant_id: f.drink.variantId, quantity: 3 },
      ],
    });
    // (1200 + 50 + 100 + 150) × 2 = 3000; 250 × 3 = 750.
    const pizzaTax = includedTax(3000, 'standard');
    const drinkTax = includedTax(750, 'reduced');
    expect(q).toEqual({
      open: true,
      order_type: 'takeaway',
      goods: {
        ok: true,
        subtotal_cents: 3750,
        tax_cents: pizzaTax + drinkTax,
        item_totals: [
          { item_id: f.pizza.itemId, total_cents: 3000 },
          { item_id: f.drink.itemId, total_cents: 750 },
        ],
        lines: [
          expect.objectContaining({
            item_name: 'Pizza Testfall (erfunden)',
            variant_name: 'gross',
            quantity: 2,
            unit_price_cents: 1200,
            tax_rate: 'standard',
            piece_total_cents: 1500,
            line_total_cents: 3000,
            tax_cents: pizzaTax,
            options_snapshot: [
              { name: 'Basilikum (erfunden)', surcharge_cents: 50 },
              { name: 'Ananas (erfunden)', surcharge_cents: 100 },
              { name: 'Zwiebeln (erfunden)', surcharge_cents: 150 },
            ],
            removals_snapshot: [],
            credit_cents: 0,
          }),
          expect.objectContaining({
            item_name: 'Limonade (erfunden)',
            quantity: 3,
            unit_price_cents: 250,
            tax_rate: 'reduced',
            piece_total_cents: 250,
            line_total_cents: 750,
            tax_cents: drinkTax,
            options_snapshot: [],
            removals_snapshot: [],
            credit_cents: 0,
          }),
        ],
      },
      // Ohne Zone kein Lieferteil und kein Fehlbetrag.
      charge: { kind: 'collect', computed_total_cents: 3750, exceeds_limits: false },
    });
  });

  it('names the price of one piece and the total per item, the same values as the lines', async () => {
    const q = await quote({
      order_type: 'takeaway',
      items: [
        {
          item_id: f.pizza.itemId,
          variant_id: f.pizza.variantId,
          quantity: 2,
          option_ids: [f.pizzaOptions.basil, f.pizzaOptions.onion],
        },
        { item_id: f.drink.itemId, variant_id: f.drink.variantId, quantity: 3 },
        { item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 1 },
      ],
    });
    if (!q.goods.ok) throw new Error('test: expected priced goods');
    const { lines } = q.goods;
    const [extras, drink, plain] = lines;
    if (extras === undefined || drink === undefined || plain === undefined) {
      throw new Error('test: expected three lines');
    }

    // (1200 + 50 + 150) × 2 = 2800; 250 × 3 = 750; 1200 × 1 = 1200.
    expect(lines.map((line) => line.piece_total_cents)).toEqual([1400, 250, 1200]);
    for (const line of lines) {
      expect(line.piece_total_cents * line.quantity).toBe(line.line_total_cents);
    }
    expect(q.goods.item_totals).toEqual([
      {
        item_id: f.pizza.itemId,
        total_cents: extras.line_total_cents + plain.line_total_cents,
      },
      { item_id: f.drink.itemId, total_cents: drink.line_total_cents },
    ]);
    expect(q.goods.item_totals.reduce((sum, total) => sum + total.total_cents, 0)).toBe(
      q.goods.subtotal_cents,
    );
  });

  it('names no total per item for a rejected position', async () => {
    const q = await quote({
      order_type: 'pickup',
      items: [{ item_id: f.soldOut.itemId, variant_id: f.soldOut.variantId, quantity: 1 }],
    });

    expect(q.goods).toEqual({ ok: false, error: 'item_unavailable', item_index: 0 });
  });

  it('adds the delivery fee of the zone to the total', async () => {
    const q = await quote(delivery(POSTAL.edge, [pizzaOnce(), pizzaOnce()]));
    expect(q).toMatchObject({
      goods: { ok: true, subtotal_cents: 2400 },
      charge: { minimum_order_shortfall_cents: 0, computed_total_cents: 2400 + 400 },
    });
  });

  it('reports exceeded limits only once the delivery fee is added', async () => {
    // 10 × 99 990 = 999 900 liegt unter der Summengrenze, erst mit 250 Gebuehr darueber.
    const items = [
      { item_id: f.nearLimit.itemId, variant_id: f.nearLimit.variantId, quantity: 10 },
    ];
    const pickup = await quote({ order_type: 'pickup', items });
    const delivered = await quote(delivery(POSTAL.centre, items));
    expect(pickup).toMatchObject({
      charge: { computed_total_cents: 999_900, exceeds_limits: false },
    });
    expect(delivered).toMatchObject({
      charge: { computed_total_cents: 1_000_150, exceeds_limits: true },
    });
  });

  it('reports a unit price above the limit as exceeded limits', async () => {
    const q = await quote({
      order_type: 'pickup',
      items: [{ item_id: f.overUnit.itemId, variant_id: f.overUnit.variantId, quantity: 1 }],
    });
    expect(q).toMatchObject({ goods: { ok: true }, charge: { exceeds_limits: true } });
  });

  describe('delivery without a place', () => {
    function noPlace(items: Draft['items']): Draft {
      return { order_type: 'delivery', items };
    }

    it('prices the goods and gives neither a zone, a fee nor a charge', async () => {
      const q = await quote(noPlace([pizzaOnce()]));
      expect(q).toEqual({
        open: true,
        order_type: 'delivery',
        delivery: { awaiting_place: true },
        goods: {
          ok: true,
          subtotal_cents: 1200,
          tax_cents: includedTax(1200, 'standard'),
          item_totals: [{ item_id: f.pizza.itemId, total_cents: 1200 }],
          lines: [
            expect.objectContaining({
              line_total_cents: 1200,
              unit_price_cents: 1200,
              piece_total_cents: 1200,
            }),
          ],
        },
        charge: null,
      });
    });

    it('prices the goods the same as with a place', async () => {
      const items = [
        {
          item_id: f.pizza.itemId,
          variant_id: f.pizza.variantId,
          quantity: 2,
          option_ids: [f.pizzaOptions.onion],
        },
        { item_id: f.drink.itemId, variant_id: f.drink.variantId, quantity: 3 },
      ];
      const without = await quote(noPlace(items));
      const withPlace = await quote(delivery(POSTAL.centre, items));
      expect(without.goods).toEqual(withPlace.goods);
    });

    it('names the rejected position at its index', async () => {
      const q = await quote(
        noPlace([
          pizzaOnce(),
          { item_id: f.soldOut.itemId, variant_id: f.soldOut.variantId, quantity: 1 },
        ]),
      );
      expect(q).toEqual({
        open: true,
        order_type: 'delivery',
        delivery: { awaiting_place: true },
        goods: { ok: false, error: 'item_unavailable', item_index: 1 },
        charge: null,
      });
    });

    it('reads the opening hours first: closed comes before the missing place', async () => {
      const q = await quote(noPlace([pizzaOnce()]), TUESDAY_BEFORE_OPEN_BERLIN);
      expect(q).toMatchObject({
        open: false,
        reopens_at: '2026-10-06T09:00:00.000Z',
        goods: { ok: true, subtotal_cents: 1200 },
        charge: null,
      });
      expect(q).not.toHaveProperty('delivery');
    });
  });

  it('returns lines in receipt form, without the resolved extras of the kernel', async () => {
    const q = await quote({
      order_type: 'pickup',
      items: [
        {
          item_id: f.pizza.itemId,
          variant_id: f.pizza.variantId,
          quantity: 1,
          option_ids: [f.pizzaOptions.basil],
        },
      ],
    });
    if (!q.goods.ok) throw new Error('test: expected priced goods');
    expect(Object.keys(q.goods.lines[0] ?? {}).sort()).toEqual([
      'choices_snapshot',
      'credit_cents',
      'item_name',
      'item_number',
      'line_total_cents',
      'offer',
      'options_snapshot',
      'piece_total_cents',
      'quantity',
      'removals_snapshot',
      'tax_cents',
      'tax_rate',
      'unit_price_cents',
      'variant_name',
    ]);
  });
});
