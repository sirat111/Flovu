import { describe, expect, it } from 'vitest';
import { OrderDetailPositionSchema, QuoteLineSchema } from '@fluvo/schemas';

// Angebotsstand je Position in den Lese-Wegen (ADR 0065 Punkt 4): Vorschau und Bestelldetail fuehren ihn als
// Pflichtfeld ohne Vorgabewert, `null` ohne Angebot. Ein Angebot liegt immer unter dem Kartenpreis, wie die CHECKs der
// Zeile. Erfundene Namen.

const OFFER = {
  offer_id: '00000000-0000-4000-8000-0000000000a1',
  name: 'Pizzatag (erfunden)',
  list_price_cents: 950,
};

const quoteLine = {
  item_name: 'Pizza Margherita (erfunden)',
  item_number: '10',
  variant_name: '28 cm',
  quantity: 2,
  unit_price_cents: 700,
  tax_rate: 'reduced',
  piece_total_cents: 700,
  line_total_cents: 1400,
  tax_cents: 92,
  choices_snapshot: [],
  options_snapshot: [],
  removals_snapshot: [],
  credit_cents: 0,
  offer: OFFER,
};

const detailPosition = {
  position_no: 1,
  quantity: 2,
  item_number: '10',
  item_name: 'Pizza Margherita (erfunden)',
  variant_name: '28 cm',
  unit_price_cents: 700,
  line_total_cents: 1400,
  choices: [],
  options: [],
  removals: [],
  credit_cents: 0,
  note: null,
  offer: OFFER,
};

// Angebot 7,00 €, Extra 3,00 €, zwei Stueck, Karte 9,50 €: Der Stueckpreis mit Extra liegt ueber dem Kartenpreis, der
// Grundpreis darunter. Verglichen wird nur der Grundpreis, wie `order_items_offer_price_ck`.
const EXTRA = { name: 'Extra Käse (erfunden)', surcharge_cents: 300 };
const quoteLineWithExtra = {
  ...quoteLine,
  options_snapshot: [EXTRA],
  piece_total_cents: 1000,
  line_total_cents: 2000,
};
const detailPositionWithExtra = { ...detailPosition, options: [EXTRA], line_total_cents: 2000 };

function withoutOffer<T extends { offer: unknown }>(value: T): Omit<T, 'offer'> {
  const { offer: _dropped, ...rest } = value;
  return rest;
}

describe.each([
  {
    form: 'line of the quote',
    schema: QuoteLineSchema,
    valid: quoteLine,
    withExtra: quoteLineWithExtra,
  },
  {
    form: 'position of the detail',
    schema: OrderDetailPositionSchema,
    valid: detailPosition,
    withExtra: detailPositionWithExtra,
  },
])('offer on a $form', ({ schema, valid, withExtra }) => {
  it('carries the offer with its name and menu price', () => {
    expect(schema.parse(valid).offer).toEqual(OFFER);
  });

  it('accepts an extra that lifts the piece above the menu price: only the base price is compared', () => {
    expect(schema.safeParse(withExtra).success).toBe(true);
  });

  it('carries null without an offer', () => {
    expect(schema.parse({ ...valid, offer: null }).offer).toBeNull();
  });

  it('rejects a line without the field', () => {
    expect(schema.safeParse(withoutOffer(valid)).success).toBe(false);
  });

  it.each([700, 650])('rejects a menu price of %i, not above the unit price', (list) => {
    expect(
      schema.safeParse({ ...valid, offer: { ...OFFER, list_price_cents: list } }).success,
    ).toBe(false);
  });

  it('rejects an incomplete offer and a blank name', () => {
    expect(schema.safeParse({ ...valid, offer: { ...OFFER, name: '   ' } }).success).toBe(false);
    expect(
      schema.safeParse({ ...valid, offer: { offer_id: OFFER.offer_id, name: OFFER.name } }).success,
    ).toBe(false);
  });
});
