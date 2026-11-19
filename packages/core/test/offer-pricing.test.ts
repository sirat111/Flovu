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
    holidays: false,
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
    expect(
      dailyPriceFor(pizzaA28, { offers: [offer()], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({
      kind: 'offer',
      unit_price_cents: 700,
      offer: { offer_id: OFFER_1, name: 'Testtag Pizza', list_price_cents: 950 },
    });
  });

  it('does not apply a category offer with a size to another size of the same dish', () => {
    expect(
      dailyPriceFor(pizzaA32, { offers: [offer()], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({ kind: 'none' });
    expect(
      dailyPriceFor(pizzaA32, {
        offers: [offer({ size_id: SIZE_32 })],
        on: ON_MONDAY_PICKUP,
        is_holiday: false,
      }),
    ).toMatchObject({
      kind: 'offer',
      unit_price_cents: 700,
    });
  });

  it('applies a category offer without a size to every variant of the category', () => {
    const anySize = offer({ size_id: null });
    expect(
      dailyPriceFor(pizzaA28, { offers: [anySize], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toMatchObject({
      kind: 'offer',
      unit_price_cents: 700,
    });
    expect(
      dailyPriceFor(pizzaA32, { offers: [anySize], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({
      kind: 'offer',
      unit_price_cents: 700,
      offer: { offer_id: OFFER_1, name: 'Testtag Pizza', list_price_cents: 1250 },
    });
  });

  it('does not apply a category offer to a dish of another category', () => {
    const pastaPrice = offer({ size_id: null, price_cents: 500 });
    expect(
      dailyPriceFor(pasta, { offers: [pastaPrice], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({ kind: 'none' });
    expect(
      dailyPriceFor(pasta, {
        offers: [{ ...pastaPrice, category_id: CAT_PASTA }],
        on: ON_MONDAY_PICKUP,
        is_holiday: false,
      }),
    ).toMatchObject({
      kind: 'offer',
      unit_price_cents: 500,
    });
  });

  it('applies to a variant with a single price only when the offer has no size', () => {
    const pastaOffer = offer({ category_id: CAT_PASTA, size_id: null, price_cents: 600 });
    expect(
      dailyPriceFor(pasta, { offers: [pastaOffer], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({
      kind: 'offer',
      unit_price_cents: 600,
      offer: { offer_id: OFFER_1, name: 'Testtag Pizza', list_price_cents: 890 },
    });
    expect(
      dailyPriceFor(pasta, {
        offers: [{ ...pastaOffer, size_id: SIZE_28 }],
        on: ON_MONDAY_PICKUP,
        is_holiday: false,
      }),
    ).toEqual({
      kind: 'none',
    });
  });

  it('excludes a dish in every size with an exclude entry without size', () => {
    const withExclusion = offer({
      size_id: null,
      items: [{ item_id: ITEM_PIZZA_A, size_id: null, role: 'exclude', archived_at: null }],
    });
    expect(
      dailyPriceFor(pizzaA28, { offers: [withExclusion], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({ kind: 'none' });
    expect(
      dailyPriceFor(pizzaA32, { offers: [withExclusion], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({ kind: 'none' });
    expect(
      dailyPriceFor(pizzaB28, { offers: [withExclusion], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toMatchObject({
      kind: 'offer',
      unit_price_cents: 700,
    });
  });

  it('excludes only the named size with an exclude entry with size', () => {
    const withExclusion = offer({
      size_id: null,
      items: [{ item_id: ITEM_PIZZA_A, size_id: SIZE_28, role: 'exclude', archived_at: null }],
    });
    expect(
      dailyPriceFor(pizzaA28, { offers: [withExclusion], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({ kind: 'none' });
    expect(
      dailyPriceFor(pizzaA32, { offers: [withExclusion], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toMatchObject({
      kind: 'offer',
      unit_price_cents: 700,
    });
  });

  it('ignores an archived exclude entry', () => {
    const withExclusion = offer({
      items: [{ item_id: ITEM_PIZZA_A, size_id: null, role: 'exclude', archived_at: ARCHIVED }],
    });
    expect(
      dailyPriceFor(pizzaA28, { offers: [withExclusion], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toMatchObject({
      kind: 'offer',
      unit_price_cents: 700,
    });
  });

  it('ignores an include entry on a category offer', () => {
    const withInclude = offer({
      items: [{ item_id: ITEM_PASTA, size_id: null, role: 'include', archived_at: null }],
    });
    expect(
      dailyPriceFor(pasta, { offers: [withInclude], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({ kind: 'none' });
    expect(
      dailyPriceFor(pizzaA28, { offers: [withInclude], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toMatchObject({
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
    expect(
      dailyPriceFor(pizzaA28, { offers: [inconsistent], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({ kind: 'none' });
    expect(
      dailyPriceFor(pizzaA28, {
        offers: [{ ...inconsistent, size_id: null }],
        on: ON_MONDAY_PICKUP,
        is_holiday: false,
      }),
    ).toMatchObject({ kind: 'offer', unit_price_cents: 700 });
  });
  it('keeps a sized category offer when the exclusion names another size of the dish', () => {
    const withExclusion = offer({
      items: [{ item_id: ITEM_PIZZA_A, size_id: SIZE_32, role: 'exclude', archived_at: null }],
    });
    expect(
      dailyPriceFor(pizzaA28, { offers: [withExclusion], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({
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
    expect(
      dailyPriceFor(pasta, { offers: [pastaOffer], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({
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
    expect(
      dailyPriceFor(pizzaA28, { offers: [mixed], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({ kind: 'none' });
    expect(
      dailyPriceFor(pizzaB28, { offers: [mixed], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({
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
    expect(
      dailyPriceFor(pizzaA28, { offers: [offerA], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toMatchObject({
      kind: 'offer',
      unit_price_cents: 700,
    });
    expect(
      dailyPriceFor(pizzaA32, { offers: [offerA], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toMatchObject({
      kind: 'offer',
      unit_price_cents: 700,
    });
    expect(
      dailyPriceFor(pizzaB28, { offers: [offerA], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({ kind: 'none' });
  });

  it('applies an include entry with size only to that size', () => {
    const offerA = list([
      { item_id: ITEM_PIZZA_A, size_id: SIZE_32, role: 'include', archived_at: null },
    ]);
    expect(
      dailyPriceFor(pizzaA32, { offers: [offerA], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({
      kind: 'offer',
      unit_price_cents: 700,
      offer: { offer_id: OFFER_1, name: 'Testtag Pizza', list_price_cents: 1250 },
    });
    expect(
      dailyPriceFor(pizzaA28, { offers: [offerA], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({ kind: 'none' });
  });

  it('applies an include entry without size to a variant with a single price', () => {
    const offerPasta = list([
      { item_id: ITEM_PASTA, size_id: null, role: 'include', archived_at: null },
    ]);
    expect(
      dailyPriceFor(pasta, { offers: [offerPasta], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toMatchObject({
      kind: 'offer',
      unit_price_cents: 700,
    });
  });

  it('applies to every size when a list holds a sized and an unsized include for the dish', () => {
    const both = list([
      { item_id: ITEM_PIZZA_A, size_id: SIZE_32, role: 'include', archived_at: null },
      { item_id: ITEM_PIZZA_A, size_id: null, role: 'include', archived_at: null },
    ]);
    expect(
      dailyPriceFor(pizzaA28, { offers: [both], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({
      kind: 'offer',
      unit_price_cents: 700,
      offer: { offer_id: OFFER_1, name: 'Testtag Pizza', list_price_cents: 950 },
    });
    expect(
      dailyPriceFor(pizzaA32, { offers: [both], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({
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
    expect(
      dailyPriceFor(pizzaA28, { offers: [offerA], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({ kind: 'none' });
    expect(
      dailyPriceFor(pizzaB28, { offers: [offerA], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toMatchObject({ kind: 'offer' });
  });

  it('ignores an archived include entry', () => {
    const archived = list([
      { item_id: ITEM_PIZZA_A, size_id: null, role: 'include', archived_at: ARCHIVED },
    ]);
    expect(
      dailyPriceFor(pizzaA28, { offers: [archived], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({ kind: 'none' });
    const current = list([
      { item_id: ITEM_PIZZA_A, size_id: null, role: 'include', archived_at: null },
    ]);
    expect(
      dailyPriceFor(pizzaA28, { offers: [current], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toMatchObject({ kind: 'offer' });
  });
});

describe('dailyPriceFor — validity', () => {
  it('does not apply on a weekday outside the offer', () => {
    expect(
      dailyPriceFor(pizzaA28, {
        offers: [offer()],
        on: { business_date: TUESDAY, order_type: 'pickup' },
        is_holiday: false,
      }),
    ).toEqual({ kind: 'none' });
    expect(
      dailyPriceFor(pizzaA28, {
        offers: [offer({ weekdays: [2, 5] })],
        on: {
          business_date: TUESDAY,
          order_type: 'pickup',
        },
        is_holiday: false,
      }),
    ).toMatchObject({ kind: 'offer', unit_price_cents: 700 });
  });

  it('reads Sunday as weekday 0', () => {
    expect(
      dailyPriceFor(pizzaA28, {
        offers: [offer({ weekdays: [0] })],
        on: {
          business_date: '2026-11-15',
          order_type: 'pickup',
        },
        is_holiday: false,
      }),
    ).toMatchObject({ kind: 'offer', unit_price_cents: 700 });
    expect(
      dailyPriceFor(pizzaA28, {
        offers: [offer({ weekdays: [6] })],
        on: {
          business_date: '2026-11-15',
          order_type: 'pickup',
        },
        is_holiday: false,
      }),
    ).toEqual({ kind: 'none' });
  });

  it('does not apply to an order type outside the offer', () => {
    const pickupOnly = offer({ order_types: ['pickup', 'takeaway'] });
    expect(
      dailyPriceFor(pizzaA28, {
        offers: [pickupOnly],
        on: { business_date: MONDAY, order_type: 'delivery' },
        is_holiday: false,
      }),
    ).toEqual({ kind: 'none' });
    expect(
      dailyPriceFor(pizzaA28, {
        offers: [pickupOnly],
        on: { business_date: MONDAY, order_type: 'takeaway' },
        is_holiday: false,
      }),
    ).toMatchObject({ kind: 'offer' });
  });

  it('does not apply when switched off', () => {
    expect(
      dailyPriceFor(pizzaA28, {
        offers: [offer({ active: false })],
        on: ON_MONDAY_PICKUP,
        is_holiday: false,
      }),
    ).toEqual({
      kind: 'none',
    });
    expect(
      dailyPriceFor(pizzaA28, {
        offers: [offer({ active: true })],
        on: ON_MONDAY_PICKUP,
        is_holiday: false,
      }),
    ).toMatchObject({
      kind: 'offer',
    });
  });

  it('does not apply when archived', () => {
    expect(
      dailyPriceFor(pizzaA28, {
        offers: [offer({ archived_at: ARCHIVED })],
        on: ON_MONDAY_PICKUP,
        is_holiday: false,
      }),
    ).toEqual({
      kind: 'none',
    });
    expect(
      dailyPriceFor(pizzaA28, {
        offers: [offer({ archived_at: null })],
        on: ON_MONDAY_PICKUP,
        is_holiday: false,
      }),
    ).toMatchObject({ kind: 'offer' });
  });

  it('does not apply to a variant with a list price of zero', () => {
    const free: OfferTarget = { ...pizzaA28, price_cents: 0 };
    expect(
      dailyPriceFor(free, {
        offers: [offer({ price_cents: 1 })],
        on: ON_MONDAY_PICKUP,
        is_holiday: false,
      }),
    ).toEqual({
      kind: 'none',
    });
  });

  it('does not apply without any offer', () => {
    expect(
      dailyPriceFor(pizzaA28, { offers: [], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual({ kind: 'none' });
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
    expect(
      dailyPriceFor(pizzaA28, { offers: [dear, cheap], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual(expected);
    expect(
      dailyPriceFor(pizzaA28, { offers: [cheap, dear], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual(expected);
  });

  it('does not apply an offer priced at the list price', () => {
    expect(
      dailyPriceFor(pizzaA28, {
        offers: [offer({ price_cents: 950 })],
        on: ON_MONDAY_PICKUP,
        is_holiday: false,
      }),
    ).toEqual({
      kind: 'none',
    });
    expect(
      dailyPriceFor(pizzaA28, {
        offers: [offer({ price_cents: 949 })],
        on: ON_MONDAY_PICKUP,
        is_holiday: false,
      }),
    ).toMatchObject({
      kind: 'offer',
      unit_price_cents: 949,
    });
  });

  it('does not apply an offer priced above the list price', () => {
    expect(
      dailyPriceFor(pizzaA28, {
        offers: [offer({ price_cents: 1000 })],
        on: ON_MONDAY_PICKUP,
        is_holiday: false,
      }),
    ).toEqual({
      kind: 'none',
    });
    // Dasselbe Angebot liegt unter dem Kartenpreis der groesseren Variante und wirkt dort.
    expect(
      dailyPriceFor(pizzaA32, {
        offers: [offer({ size_id: null, price_cents: 1000 })],
        on: ON_MONDAY_PICKUP,
        is_holiday: false,
      }),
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
    expect(
      dailyPriceFor(pizzaA32, {
        offers: [sized, anySize],
        on: ON_MONDAY_PICKUP,
        is_holiday: false,
      }),
    ).toEqual(expected);
    expect(
      dailyPriceFor(pizzaA32, {
        offers: [anySize, sized],
        on: ON_MONDAY_PICKUP,
        is_holiday: false,
      }),
    ).toEqual(expected);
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
    expect(
      dailyPriceFor(pizzaA28, { offers: [lower, upper], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual(expected);
    expect(
      dailyPriceFor(pizzaA28, { offers: [upper, lower], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual(expected);
  });

  it('breaks a tie of price and name by id regardless of input order', () => {
    const first = offer({ id: OFFER_1, name: 'Gleichtag' });
    const second = offer({ id: OFFER_2, name: 'Gleichtag' });
    const expected = {
      kind: 'offer',
      unit_price_cents: 700,
      offer: { offer_id: OFFER_1, name: 'Gleichtag', list_price_cents: 950 },
    };
    expect(
      dailyPriceFor(pizzaA28, { offers: [second, first], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual(expected);
    expect(
      dailyPriceFor(pizzaA28, { offers: [first, second], on: ON_MONDAY_PICKUP, is_holiday: false }),
    ).toEqual(expected);
  });
});

// Feiertage (ADR 0065, Variante B): Ein Angebot mit Feiertags-Geltung gilt zusaetzlich an einem Geschaeftstag, den der
// Inhaber als Feiertag eingetragen hat. Ein Feiertag kommt nur dazu, er schaltet kein Angebot seines Wochentags ab.
describe('dailyPriceFor — holidays', () => {
  // 2026-11-18 ist ein Mittwoch (3).
  const WEDNESDAY = '2026-11-18';
  const on = (business_date: string, is_holiday: boolean, offers: readonly DailyPriceOffer[]) => ({
    offers,
    on: { business_date, order_type: 'pickup' as const },
    is_holiday,
  });

  it('applies a "Sunday and holiday" offer on a Wednesday entered as a holiday', () => {
    const sundayAndHoliday = offer({ weekdays: [0], holidays: true });
    expect(dailyPriceFor(pizzaA28, on(WEDNESDAY, true, [sundayAndHoliday]))).toEqual({
      kind: 'offer',
      unit_price_cents: 700,
      offer: { offer_id: OFFER_1, name: 'Testtag Pizza', list_price_cents: 950 },
    });
    expect(dailyPriceFor(pizzaA28, on(WEDNESDAY, false, [sundayAndHoliday]))).toEqual({
      kind: 'none',
    });
  });

  it('does not apply a "holiday only" offer on an ordinary day', () => {
    const holidayOnly = offer({ weekdays: [], holidays: true });
    expect(dailyPriceFor(pizzaA28, on(WEDNESDAY, false, [holidayOnly]))).toEqual({ kind: 'none' });
    expect(dailyPriceFor(pizzaA28, on(MONDAY, false, [holidayOnly]))).toEqual({ kind: 'none' });
    expect(dailyPriceFor(pizzaA28, on(WEDNESDAY, true, [holidayOnly]))).toMatchObject({
      kind: 'offer',
      unit_price_cents: 700,
    });
  });

  it('does not apply an offer without holidays on a holiday outside its weekdays', () => {
    expect(dailyPriceFor(pizzaA28, on(WEDNESDAY, true, [offer({ weekdays: [0] })]))).toEqual({
      kind: 'none',
    });
  });

  it('keeps a Monday offer on a Monday that is a holiday', () => {
    expect(dailyPriceFor(pizzaA28, on(MONDAY, true, [offer({ weekdays: [1] })]))).toMatchObject({
      kind: 'offer',
      unit_price_cents: 700,
    });
  });

  it('takes the cheapest of a weekday offer and a holiday offer on a holiday', () => {
    const monday = offer({ id: OFFER_1, name: 'Montag', weekdays: [1], price_cents: 800 });
    const holiday = offer({
      id: OFFER_2,
      name: 'Feiertag',
      weekdays: [],
      holidays: true,
      price_cents: 650,
    });
    const expected = {
      kind: 'offer',
      unit_price_cents: 650,
      offer: { offer_id: OFFER_2, name: 'Feiertag', list_price_cents: 950 },
    };
    expect(dailyPriceFor(pizzaA28, on(MONDAY, true, [monday, holiday]))).toEqual(expected);
    expect(dailyPriceFor(pizzaA28, on(MONDAY, true, [holiday, monday]))).toEqual(expected);
    expect(
      dailyPriceFor(pizzaA28, on(MONDAY, true, [{ ...monday, price_cents: 600 }, holiday])),
    ).toMatchObject({ unit_price_cents: 600, offer: { offer_id: OFFER_1 } });
  });
});
