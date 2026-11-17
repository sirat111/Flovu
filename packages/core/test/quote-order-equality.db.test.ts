import { createOrder, createOrderVerdict, quoteOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedDailyPriceOffer,
  seedOfferItem,
  seedOrderableItem,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import type {
  CreateOrderError,
  CreateOrderInput,
  CreateOrderItem,
  CreateOrderResult,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  POSTAL,
  seedQuoteFixture,
  TUESDAY_BEFORE_OPEN_BERLIN,
  type QuoteFixture,
} from './helpers/quote-fixture.js';

// Eine Rechnung, ein Urteil: Fuer jeden Entwurf liefert das Urteil ueber die Rechnung denselben
// Fehlercode wie `createOrder` mit derselben Uhr — und bei Erfolg dieselben Betraege, dieselbe Zone,
// dieselbe Steuer, dieselben Zeilensummen und dieselbe Reihenfolge der Extras wie die angelegte
// Bestellung.

const TZ = 'Europe/Berlin';
const CUTOFF = '04:00';

// Gericht mit einem Tagespreis-Angebot am Dienstag (dem Tag der gemeinsamen Uhr), angelegt in `beforeAll`.
let offerDish: OrderableItem;
const USER = 'user:0a11ce00-0000-4000-8000-000000000001';

type Draft = Parameters<typeof quoteOrder>[1];

type Case = {
  readonly items: readonly CreateOrderItem[];
  readonly now?: Date;
  readonly expected: CreateOrderError | 'ok';
} & (
  | { readonly order_type: 'delivery'; readonly postal_code: string }
  | { readonly order_type: 'pickup' | 'takeaway' }
);

type NamedCase = { readonly name: string; readonly build: (f: QuoteFixture) => Case };

function one(item: { itemId: string; variantId: string }, quantity = 1): CreateOrderItem {
  return { item_id: item.itemId, variant_id: item.variantId, quantity };
}

const CASES: readonly NamedCase[] = [
  {
    name: 'delivery within a zone, with extras',
    build: (f) => ({
      order_type: 'delivery',
      postal_code: POSTAL.centre,
      items: [
        {
          ...one(f.pizza, 2),
          option_ids: [f.pizzaOptions.onion, f.pizzaOptions.basil, f.pizzaOptions.pineapple],
        },
        one(f.drink, 3),
      ],
      expected: 'ok',
    }),
  },
  {
    name: 'delivery in a zone without a delivery time',
    build: (f) => ({
      order_type: 'delivery',
      postal_code: POSTAL.edge,
      items: [one(f.pizza, 2)],
      expected: 'ok',
    }),
  },
  {
    name: 'pickup',
    build: (f) => ({
      order_type: 'pickup',
      items: [one(f.small), { ...one(f.pizza), option_ids: [f.pizzaOptions.basil] }],
      expected: 'ok',
    }),
  },
  {
    name: 'takeaway',
    build: (f) => ({ order_type: 'takeaway', items: [one(f.drink, 3)], expected: 'ok' }),
  },
  {
    name: 'pickup with a daily-price offer',
    build: (f) => ({
      order_type: 'pickup',
      items: [one(offerDish, 2), one(f.drink)],
      expected: 'ok',
    }),
  },
  {
    name: 'delivery with a daily-price offer',
    build: (f) => ({
      order_type: 'delivery',
      postal_code: POSTAL.centre,
      items: [one(offerDish, 2), one(f.small)],
      expected: 'ok',
    }),
  },
  {
    name: 'delivery below the minimum order value only at the offer price',
    build: () => ({
      order_type: 'delivery',
      postal_code: POSTAL.centre,
      items: [one(offerDish, 1)],
      expected: 'below_minimum_order',
    }),
  },
  {
    name: 'delivery outside every zone',
    build: (f) => ({
      order_type: 'delivery',
      postal_code: POSTAL.outside,
      items: [one(f.pizza, 2)],
      expected: 'outside_delivery_area',
    }),
  },
  {
    name: 'delivery to a zone without a fee',
    build: (f) => ({
      order_type: 'delivery',
      postal_code: POSTAL.noFee,
      items: [one(f.pizza, 2)],
      expected: 'delivery_unavailable',
    }),
  },
  {
    name: 'delivery while closed',
    build: (f) => ({
      order_type: 'delivery',
      postal_code: POSTAL.centre,
      items: [one(f.pizza, 2)],
      now: TUESDAY_BEFORE_OPEN_BERLIN,
      expected: 'closed',
    }),
  },
  {
    name: 'unknown item (variant of another item)',
    build: (f) => ({
      order_type: 'pickup',
      items: [{ item_id: f.pizza.itemId, variant_id: f.drink.variantId, quantity: 1 }],
      expected: 'not_found',
    }),
  },
  {
    name: 'sold-out item',
    build: (f) => ({
      order_type: 'takeaway',
      items: [one(f.soldOut)],
      expected: 'item_unavailable',
    }),
  },
  {
    name: 'extra without a surcharge for the chosen size',
    build: (f) => ({
      order_type: 'pickup',
      items: [{ ...one(f.priceless), option_ids: [f.pricelessOption] }],
      expected: 'price_missing',
    }),
  },
  {
    name: 'delivery below the minimum order value',
    build: (f) => ({
      order_type: 'delivery',
      postal_code: POSTAL.centre,
      items: [one(f.small)],
      expected: 'below_minimum_order',
    }),
  },
  {
    name: 'outside the area and sold out at once',
    build: (f) => ({
      order_type: 'delivery',
      postal_code: POSTAL.outside,
      items: [one(f.soldOut)],
      expected: 'outside_delivery_area',
    }),
  },
  {
    name: 'sold out and below the minimum at once',
    build: (f) => ({
      order_type: 'delivery',
      postal_code: POSTAL.centre,
      items: [one(f.small), one(f.soldOut)],
      expected: 'item_unavailable',
    }),
  },
  {
    name: 'unit price above the limit',
    build: (f) => ({ order_type: 'pickup', items: [one(f.overUnit)], expected: 'invalid_input' }),
  },
  {
    name: 'order total within the limit without a fee',
    build: (f) => ({ order_type: 'pickup', items: [one(f.nearLimit, 10)], expected: 'ok' }),
  },
  {
    name: 'order total above the limit only after the delivery fee',
    build: (f) => ({
      order_type: 'delivery',
      postal_code: POSTAL.centre,
      items: [one(f.nearLimit, 10)],
      expected: 'invalid_input',
    }),
  },
];

function draftOf(c: Case): Draft {
  return c.order_type === 'delivery'
    ? { order_type: 'delivery', items: c.items, delivery_address: { postal_code: c.postal_code } }
    : { order_type: c.order_type, items: c.items };
}

function inputOf(c: Case): CreateOrderInput {
  const base = {
    channel: 'manual',
    actor: USER,
    idempotency_key: `quote-equality-${randomUUID()}`,
    items: c.items,
    contact_name: 'Testkunde (erfunden)',
    contact_phone: '+49 30 23125 001',
  } as const;
  return c.order_type === 'delivery'
    ? {
        ...base,
        order_type: 'delivery',
        delivery_address: {
          street: 'Teststraße',
          house_number: '7a',
          postal_code: c.postal_code,
        },
      }
    : { ...base, order_type: c.order_type };
}

type StoredOrder = {
  subtotal_cents: number;
  total_cents: number;
  delivery_fee_cents: number | null;
  delivery_zone_id: string | null;
};
type StoredLine = {
  quantity: number;
  unit_price_cents: number;
  tax_rate: string;
  tax_cents: number;
  line_total_cents: number;
  options_snapshot: unknown;
};

describe('quoteOrder + createOrderVerdict — same outcome as createOrder', () => {
  let migrator: DbClient;
  let f: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    f = await seedQuoteFixture(migrator, 'Gleichheit');
    // Kartenpreis 1600 liegt ueber dem Mindestbestellwert der Zone Mitte (1500), der Angebotspreis 800 darunter.
    offerDish = await seedOrderableItem(migrator, f.tenantId, f.categoryId, {
      name: 'Pizza Angebot (erfunden)',
      priceCents: 1600,
    });
    const offerId = await seedDailyPriceOffer(migrator, f.tenantId, {
      name: 'Dienstagspreis (erfunden)',
      priceCents: 800,
      weekdays: [2],
    });
    await seedOfferItem(migrator, f.tenantId, { offerId, itemId: offerDish.itemId });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function stored(orderId: string): Promise<{ order: StoredOrder; lines: StoredLine[] }> {
    return runAsTenant(migrator, f.tenantId, async () => {
      const orderRes = await migrator.query<StoredOrder>(
        `select subtotal_cents::int as subtotal_cents, total_cents::int as total_cents,
                delivery_fee_cents::int as delivery_fee_cents, delivery_zone_id
           from orders where id = $1`,
        [orderId],
      );
      const linesRes = await migrator.query<StoredLine>(
        `select quantity::int as quantity, unit_price_cents::int as unit_price_cents, tax_rate,
                tax_cents::int as tax_cents, line_total_cents::int as line_total_cents,
                options_snapshot
           from order_items where order_id = $1 and revision = 1 order by position_no`,
        [orderId],
      );
      const order = orderRes.rows[0];
      if (order === undefined) throw new Error('test: created order not readable');
      return { order, lines: linesRes.rows };
    });
  }

  it.each(CASES)('$name', async ({ build }) => {
    const c = build(f);
    const now = c.now ?? TUESDAY_NOON_BERLIN;

    const quote = await withTenant(f.tenantId, (tx) => quoteOrder(tx, draftOf(c), TZ, now, CUTOFF));
    const verdict = createOrderVerdict(quote);
    const created = await withTenant<CreateOrderResult>(f.tenantId, (tx) =>
      createOrder(tx, inputOf(c), fixedDeps(now)),
    );

    if (c.expected !== 'ok') {
      expect(created).toEqual({ ok: false, error: c.expected });
      expect(verdict).toEqual(created);
      return;
    }

    if (!created.ok || !verdict.ok) {
      throw new Error('test: expected an accepted verdict and a created order');
    }
    const { order, lines } = await stored(created.order_id);
    const terms = verdict.order_type === 'delivery' ? verdict.terms : null;

    expect(order).toEqual({
      subtotal_cents: verdict.order.subtotal_cents,
      // Ohne gesetzten Preis ist der zahlbare Betrag die berechnete Summe.
      total_cents: verdict.payable_total_cents,
      delivery_fee_cents: terms?.delivery_fee_cents ?? null,
      delivery_zone_id: terms?.zone_id ?? null,
    });
    expect(verdict.order.computed_total_cents).toBe(
      verdict.order.subtotal_cents + (terms?.delivery_fee_cents ?? 0),
    );
    expect(lines.reduce((sum, l) => sum + l.tax_cents, 0)).toBe(verdict.order.tax_cents);
    expect(lines).toEqual(
      verdict.order.lines.map((l) => ({
        quantity: l.quantity,
        unit_price_cents: l.unit_price_cents,
        tax_rate: l.tax_rate,
        tax_cents: l.tax_cents,
        line_total_cents: l.line_total_cents,
        options_snapshot: l.options_snapshot,
      })),
    );
  });
});
