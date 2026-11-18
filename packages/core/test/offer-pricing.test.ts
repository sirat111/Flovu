import { describe, expect, it } from 'vitest';
// Reine Preisregel fuer Tagespreis-Angebote (ADR 0065 Punkt 2 und 3): Welches Angebot gilt fuer eine Variante an
// einem Geschaeftstag und in einer Bestellart, und welcher Einzelpreis samt eingefrorenem Stand ergibt sich daraus.
// Alle Namen und IDs sind erfunden.
import { dailyPriceFor, type DailyPriceOffer, type OfferTarget } from '../src/offer-pricing.js';

const CAT_PIZZA = '00000000-0000-4000-8000-0000000000c1';
const CAT_PASTA = '00000000-0000-4000-8000-0000000000c2';
const SIZE_28 = '00000000-0000-4000-8000-000000000028';
const SIZE_32 = '00000000-0000-4000-8000-000000000032';
const ITEM_PIZZA_A = '00000000-0000-4000-8000-0000000000b1';
const ITEM_PIZZA_B = '00000000-0000-4000-8000-0000000000b2';
const ITEM_PASTA = '00000000-0000-4000-8000-0000000000b3';
const OFFER_1 = '00000000-0000-4000-8000-0000000000f1';
const OFFER_2 = '00000000-0000-4000-8000-0000000000f2';

// 2026-11-16 ist ein Montag (1), 2026-11-17 ein Dienstag (2).
const MONDAY = '2026-11-16';
const TUESDAY = '2026-11-17';
const ON_MONDAY_PICKUP = { business_date: MONDAY, order_type: 'pickup' } as const;

const pizzaA28: OfferTarget = {
  item_id: ITEM_PIZZA_A,
  category_id: CAT_PIZZA,
  size_id: SIZE_28,
  price_cents: 950,
};
const pizzaA32: OfferTarget = { ...pizzaA28, size_id: SIZE_32, price_cents: 1250 };
const pizzaB28: OfferTarget = { ...pizzaA28, item_id: ITEM_PIZZA_B, price_cents: 1050 };
const pasta: OfferTarget = {
  item_id: ITEM_PASTA,
  category_id: CAT_PASTA,
  size_id: null,
  price_cents: 890,
};

function offer(overrides: Partial<DailyPriceOffer> = {}): DailyPriceOffer {
  return {
    id: OFFER_1,
    kind: 'daily_price',
    name: 'Testtag Pizza',
    price_cents: 700,
    weekdays: [1],
    order_types: ['delivery', 'pickup', 'takeaway'],
    active: true,
    category_id: CAT_PIZZA,
    size_id: SIZE_28,
    archived_at: null,
    items: [],
    ...overrides,
  };
}

const ARCHIVED = '2026-11-01T10:00:00.000Z';

describe('dailyPriceFor — category mode', () => {
  it('applies a category offer with a size to a variant of that size', () => {
    expect(dailyPriceFor(pizzaA28, [offer()], ON_MONDAY_PICKUP)).toEqual({
      kind: 'offer',
      unit_price_cents: 700,
      offer: { offer_id: OFFER_1, name: 'Testtag Pizza', list_price_cents: 950 },
    });
  });

  it('does not apply a category offer with a size to another size of the same dish', () => {
    expect(dailyPriceFor(pizzaA32, [offer()], ON_MONDAY_PICKUP)).toEqual({ kind: 'none' });
    expect(dailyPriceFor(pizzaA32, [offer({ size_id: SIZE_32 })], ON_MONDAY_PICKUP)).toMatchObject({
      kind: 'offer',
      unit_price_cents: 700,
    });
  });

  it('applies a category offer without a size to every variant of the category', () => {
    const anySize = offer({ size_id: null });
    expect(dailyPriceFor(pizzaA28, [anySize], ON_MONDAY_PICKUP)).toMatchObject({
      kind: 'offer',
      unit_price_cents: 700,
    });
    expect(dailyPriceFor(pizzaA32, [anySize], ON_MONDAY_PICKUP)).toEqual({
      kind: 'offer',
      unit_price_cents: 700,
      offer: { offer_id: OFFER_1, name: 'Testtag Pizza', list_price_cents: 1250 },
    });
  });

  it('does not apply a category offer to a dish of another category', () => {
    const pastaPrice = offer({ size_id: null, price_cents: 500 });
    expect(dailyPriceFor(pasta, [pastaPrice], ON_MONDAY_PICKUP)).toEqual({ kind: 'none' });
    expect(
      dailyPriceFor(pasta, [{ ...pastaPrice, category_id: CAT_PASTA }], ON_MONDAY_PICKUP),
    ).toMatchObject({
      kind: 'offer',
      unit_price_cents: 500,
    });
  });

  it('applies to a variant with a single price only when the offer has no size', () => {
    const pastaOffer = offer({ category_id: CAT_PASTA, size_id: null, price_cents: 600 });
    expect(dailyPriceFor(pasta, [pastaOffer], ON_MONDAY_PICKUP)).toEqual({
      kind: 'offer',
      unit_price_cents: 600,
      offer: { offer_id: OFFER_1, name: 'Testtag Pizza', list_price_cents: 890 },
    });
    expect(dailyPriceFor(pasta, [{ ...pastaOffer, size_id: SIZE_28 }], ON_MONDAY_PICKUP)).toEqual({
      kind: 'none',
    });
  });

  it('excludes a dish in every size with an exclude entry without size', () => {
    const withExclusion = offer({
      size_id: null,
      items: [{ item_id: ITEM_PIZZA_A, size_id: null, role: 'exclude', archived_at: null }],
    });
    expect(dailyPriceFor(pizzaA28, [withExclusion], ON_MONDAY_PICKUP)).toEqual({ kind: 'none' });
    expect(dailyPriceFor(pizzaA32, [withExclusion], ON_MONDAY_PICKUP)).toEqual({ kind: 'none' });
    expect(dailyPriceFor(pizzaB28, [withExclusion], ON_MONDAY_PICKUP)).toMatchObject({
      kind: 'offer',
      unit_price_cents: 700,
    });
  });

  it('excludes only the named size with an exclude entry with size', () => {
    const withExclusion = offer({
      size_id: null,
      items: [{ item_id: ITEM_PIZZA_A, size_id: SIZE_28, role: 'exclude', archived_at: null }],
    });
    expect(dailyPriceFor(pizzaA28, [withExclusion], ON_MONDAY_PICKUP)).toEqual({ kind: 'none' });
    expect(dailyPriceFor(pizzaA32, [withExclusion], ON_MONDAY_PICKUP)).toMatchObject({
      kind: 'offer',
      unit_price_cents: 700,
    });
  });

  it('ignores an archived exclude entry', () => {
    const withExclusion = offer({
      items: [{ item_id: ITEM_PIZZA_A, size_id: null, role: 'exclude', archived_at: ARCHIVED }],
    });
    expect(dailyPriceFor(pizzaA28, [withExclusion], ON_MONDAY_PICKUP)).toMatchObject({
      kind: 'offer',
      unit_price_cents: 700,
    });
  });

  it('ignores an include entry on a category offer', () => {
    const withInclude = offer({
      items: [{ item_id: ITEM_PASTA, size_id: null, role: 'include', archived_at: null }],
    });
    expect(dailyPriceFor(pasta, [withInclude], ON_MONDAY_PICKUP)).toEqual({ kind: 'none' });
    expect(dailyPriceFor(pizzaA28, [withInclude], ON_MONDAY_PICKUP)).toMatchObject({
      kind: 'offer',
      unit_price_cents: 700,
    });
  });

  it('does not apply an offer with a size but without a category', () => {
    const inconsistent = offer({
      category_id: null,
      size_id: SIZE_28,
      items: [{ item_id: ITEM_PIZZA_A, size_id: null, role: 'include', archived_at: null }],
    });
    expect(dailyPriceFor(pizzaA28, [inconsistent], ON_MONDAY_PICKUP)).toEqual({ kind: 'none' });
    expect(
      dailyPriceFor(pizzaA28, [{ ...inconsistent, size_id: null }], ON_MONDAY_PICKUP),
    ).toMatchObject({ kind: 'offer', unit_price_cents: 700 });
  });
  it('keeps a sized category offer when the exclusion names another size of the dish', () => {
    const withExclusion = offer({
      items: [{ item_id: ITEM_PIZZA_A, size_id: SIZE_32, role: 'exclude', archived_at: null }],
    });
    expect(dailyPriceFor(pizzaA28, [withExclusion], ON_MONDAY_PICKUP)).toEqual({
      kind: 'offer',
      unit_price_cents: 700,
      offer: { offer_id: OFFER_1, name: 'Testtag Pizza', list_price_cents: 950 },
    });
  });

  it('keeps the offer for a variant without size when the exclusion names a size', () => {
    const pastaOffer = offer({
      category_id: CAT_PASTA,
      size_id: null,
      price_cents: 600,
      items: [{ item_id: ITEM_PASTA, size_id: SIZE_28, role: 'exclude', archived_at: null }],
    });
    expect(dailyPriceFor(pasta, [pastaOffer], ON_MONDAY_PICKUP)).toEqual({
      kind: 'offer',
      unit_price_cents: 600,
      offer: { offer_id: OFFER_1, name: 'Testtag Pizza', list_price_cents: 890 },
    });
  });

  it('excludes a dish that carries both an include and an exclude entry', () => {
    const mixed = offer({
      items: [
        { item_id: ITEM_PIZZA_A, size_id: null, role: 'include', archived_at: null },
        { item_id: ITEM_PIZZA_A, size_id: null, role: 'exclude', archived_at: null },
      ],
    });
    expect(dailyPriceFor(pizzaA28, [mixed], ON_MONDAY_PICKUP)).toEqual({ kind: 'none' });
    expect(dailyPriceFor(pizzaB28, [mixed], ON_MONDAY_PICKUP)).toEqual({
      kind: 'offer',
      unit_price_cents: 700,
      offer: { offer_id: OFFER_1, name: 'Testtag Pizza', list_price_cents: 1050 },
    });
  });
});

describe('dailyPriceFor — list mode', () => {
  const list = (items: DailyPriceOffer['items']): DailyPriceOffer =>
    offer({ category_id: null, size_id: null, items });

  it('applies an include entry without size to every variant of the dish', () => {
    const offerA = list([
      { item_id: ITEM_PIZZA_A, size_id: null, role: 'include', archived_at: null },
    ]);
    expect(dailyPriceFor(pizzaA28, [offerA], ON_MONDAY_PICKUP)).toMatchObject({
      kind: 'offer',
      unit_price_cents: 700,
    });
    expect(dailyPriceFor(pizzaA32, [offerA], ON_MONDAY_PICKUP)).toMatchObject({
      kind: 'offer',
      unit_price_cents: 700,
    });
    expect(dailyPriceFor(pizzaB28, [offerA], ON_MONDAY_PICKUP)).toEqual({ kind: 'none' });
  });

  it('applies an include entry with size only to that size', () => {
    const offerA = list([
      { item_id: ITEM_PIZZA_A, size_id: SIZE_32, role: 'include', archived_at: null },
    ]);
    expect(dailyPriceFor(pizzaA32, [offerA], ON_MONDAY_PICKUP)).toEqual({
      kind: 'offer',
      unit_price_cents: 700,
      offer: { offer_id: OFFER_1, name: 'Testtag Pizza', list_price_cents: 1250 },
    });
    expect(dailyPriceFor(pizzaA28, [offerA], ON_MONDAY_PICKUP)).toEqual({ kind: 'none' });
  });

  it('applies an include entry without size to a variant with a single price', () => {
    const offerPasta = list([
      { item_id: ITEM_PASTA, size_id: null, role: 'include', archived_at: null },
    ]);
    expect(dailyPriceFor(pasta, [offerPasta], ON_MONDAY_PICKUP)).toMatchObject({
      kind: 'offer',
      unit_price_cents: 700,
    });
  });

  it('applies to every size when a list holds a sized and an unsized include for the dish', () => {
    const both = list([
      { item_id: ITEM_PIZZA_A, size_id: SIZE_32, role: 'include', archived_at: null },
      { item_id: ITEM_PIZZA_A, size_id: null, role: 'include', archived_at: null },
    ]);
    expect(dailyPriceFor(pizzaA28, [both], ON_MONDAY_PICKUP)).toEqual({
      kind: 'offer',
      unit_price_cents: 700,
      offer: { offer_id: OFFER_1, name: 'Testtag Pizza', list_price_cents: 950 },
    });
    expect(dailyPriceFor(pizzaA32, [both], ON_MONDAY_PICKUP)).toEqual({
      kind: 'offer',
      unit_price_cents: 700,
      offer: { offer_id: OFFER_1, name: 'Testtag Pizza', list_price_cents: 1250 },
    });
  });

  it('ignores an exclude entry in a list', () => {
    const offerA = list([
      { item_id: ITEM_PIZZA_A, size_id: null, role: 'exclude', archived_at: null },
      { item_id: ITEM_PIZZA_B, size_id: null, role: 'include', archived_at: null },
    ]);
    expect(dailyPriceFor(pizzaA28, [offerA], ON_MONDAY_PICKUP)).toEqual({ kind: 'none' });
    expect(dailyPriceFor(pizzaB28, [offerA], ON_MONDAY_PICKUP)).toMatchObject({ kind: 'offer' });
  });

  it('ignores an archived include entry', () => {
    const archived = list([
      { item_id: ITEM_PIZZA_A, size_id: null, role: 'include', archived_at: ARCHIVED },
    ]);
    expect(dailyPriceFor(pizzaA28, [archived], ON_MONDAY_PICKUP)).toEqual({ kind: 'none' });
    const current = list([
      { item_id: ITEM_PIZZA_A, size_id: null, role: 'include', archived_at: null },
    ]);
    expect(dailyPriceFor(pizzaA28, [current], ON_MONDAY_PICKUP)).toMatchObject({ kind: 'offer' });
  });
});

describe('dailyPriceFor — validity', () => {
  it('does not apply on a weekday outside the offer', () => {
    expect(
      dailyPriceFor(pizzaA28, [offer()], { business_date: TUESDAY, order_type: 'pickup' }),
    ).toEqual({ kind: 'none' });
    expect(
      dailyPriceFor(pizzaA28, [offer({ weekdays: [2, 5] })], {
        business_date: TUESDAY,
        order_type: 'pickup',
      }),
    ).toMatchObject({ kind: 'offer', unit_price_cents: 700 });
  });

  it('reads Sunday as weekday 0', () => {
    expect(
      dailyPriceFor(pizzaA28, [offer({ weekdays: [0] })], {
        business_date: '2026-11-15',
        order_type: 'pickup',
      }),
    ).toMatchObject({ kind: 'offer', unit_price_cents: 700 });
    expect(
      dailyPriceFor(pizzaA28, [offer({ weekdays: [6] })], {
        business_date: '2026-11-15',
        order_type: 'pickup',
      }),
    ).toEqual({ kind: 'none' });
  });

  it('does not apply to an order type outside the offer', () => {
    const pickupOnly = offer({ order_types: ['pickup', 'takeaway'] });
    expect(
      dailyPriceFor(pizzaA28, [pickupOnly], { business_date: MONDAY, order_type: 'delivery' }),
    ).toEqual({ kind: 'none' });
    expect(
      dailyPriceFor(pizzaA28, [pickupOnly], { business_date: MONDAY, order_type: 'takeaway' }),
    ).toMatchObject({ kind: 'offer' });
  });

  it('does not apply when switched off', () => {
    expect(dailyPriceFor(pizzaA28, [offer({ active: false })], ON_MONDAY_PICKUP)).toEqual({
      kind: 'none',
    });
    expect(dailyPriceFor(pizzaA28, [offer({ active: true })], ON_MONDAY_PICKUP)).toMatchObject({
      kind: 'offer',
    });
  });

  it('does not apply when archived', () => {
    expect(dailyPriceFor(pizzaA28, [offer({ archived_at: ARCHIVED })], ON_MONDAY_PICKUP)).toEqual({
      kind: 'none',
    });
    expect(dailyPriceFor(pizzaA28, [offer({ archived_at: null })], ON_MONDAY_PICKUP)).toMatchObject(
      { kind: 'offer' },
    );
  });

  it('does not apply to a variant with a list price of zero', () => {
    const free: OfferTarget = { ...pizzaA28, price_cents: 0 };
    expect(dailyPriceFor(free, [offer({ price_cents: 1 })], ON_MONDAY_PICKUP)).toEqual({
      kind: 'none',
    });
  });

  it('does not apply without any offer', () => {
    expect(dailyPriceFor(pizzaA28, [], ON_MONDAY_PICKUP)).toEqual({ kind: 'none' });
  });
});

describe('dailyPriceFor — choosing among offers', () => {
  it('takes the lowest price when several offers apply', () => {
    const cheap = offer({ id: OFFER_2, name: 'Zweiter Testtag', price_cents: 650 });
    const dear = offer({ price_cents: 800 });
    const expected = {
      kind: 'offer',
      unit_price_cents: 650,
      offer: { offer_id: OFFER_2, name: 'Zweiter Testtag', list_price_cents: 950 },
    };
    expect(dailyPriceFor(pizzaA28, [dear, cheap], ON_MONDAY_PICKUP)).toEqual(expected);
    expect(dailyPriceFor(pizzaA28, [cheap, dear], ON_MONDAY_PICKUP)).toEqual(expected);
  });

  it('does not apply an offer priced at the list price', () => {
    expect(dailyPriceFor(pizzaA28, [offer({ price_cents: 950 })], ON_MONDAY_PICKUP)).toEqual({
      kind: 'none',
    });
    expect(dailyPriceFor(pizzaA28, [offer({ price_cents: 949 })], ON_MONDAY_PICKUP)).toMatchObject({
      kind: 'offer',
      unit_price_cents: 949,
    });
  });

  it('does not apply an offer priced above the list price', () => {
    expect(dailyPriceFor(pizzaA28, [offer({ price_cents: 1000 })], ON_MONDAY_PICKUP)).toEqual({
      kind: 'none',
    });
    // Dasselbe Angebot liegt unter dem Kartenpreis der groesseren Variante und wirkt dort.
    expect(
      dailyPriceFor(pizzaA32, [offer({ size_id: null, price_cents: 1000 })], ON_MONDAY_PICKUP),
    ).toMatchObject({ kind: 'offer', unit_price_cents: 1000 });
  });

  it('takes the valid cheaper offer when another applying offer is not below the list price', () => {
    // Das erste Angebot liegt mit 1300 ueber dem Kartenpreis 1250 und wirkt nicht; das zweite gilt.
    const sized = offer({ size_id: SIZE_32, price_cents: 1300 });
    const anySize = offer({
      id: OFFER_2,
      name: 'Zweiter Testtag',
      size_id: null,
      price_cents: 1100,
    });
    const expected = {
      kind: 'offer',
      unit_price_cents: 1100,
      offer: { offer_id: OFFER_2, name: 'Zweiter Testtag', list_price_cents: 1250 },
    };
    expect(dailyPriceFor(pizzaA32, [sized, anySize], ON_MONDAY_PICKUP)).toEqual(expected);
    expect(dailyPriceFor(pizzaA32, [anySize, sized], ON_MONDAY_PICKUP)).toEqual(expected);
  });

  it('breaks a price tie by name per code unit regardless of input order', () => {
    // „Z" (U+005A) liegt vor „a" (U+0061); eine Locale-Sortierung saehe es umgekehrt.
    const upper = offer({ id: OFFER_2, name: 'Zwiebeltag' });
    const lower = offer({ id: OFFER_1, name: 'abendtag' });
    const expected = {
      kind: 'offer',
      unit_price_cents: 700,
      offer: { offer_id: OFFER_2, name: 'Zwiebeltag', list_price_cents: 950 },
    };
    expect(dailyPriceFor(pizzaA28, [lower, upper], ON_MONDAY_PICKUP)).toEqual(expected);
    expect(dailyPriceFor(pizzaA28, [upper, lower], ON_MONDAY_PICKUP)).toEqual(expected);
  });

  it('breaks a tie of price and name by id regardless of input order', () => {
    const first = offer({ id: OFFER_1, name: 'Gleichtag' });
    const second = offer({ id: OFFER_2, name: 'Gleichtag' });
    const expected = {
      kind: 'offer',
      unit_price_cents: 700,
      offer: { offer_id: OFFER_1, name: 'Gleichtag', list_price_cents: 950 },
    };
    expect(dailyPriceFor(pizzaA28, [second, first], ON_MONDAY_PICKUP)).toEqual(expected);
    expect(dailyPriceFor(pizzaA28, [first, second], ON_MONDAY_PICKUP)).toEqual(expected);
  });
});
