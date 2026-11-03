import {
  exceedsOrderLimits,
  freezeOrderLines,
  includedTax,
  itemTotalsOf,
  type OrderLineInput,
} from '@fluvo/core';
import { MAX_UNIT_PRICE_CENTS } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Reine Preisrechnung mit Extras — keine DB, keine Seiteneffekte, alles Ganzzahl in
// Cent ([FEST 5/8]). Erwartetes Verhalten:
//  - `line_total = (unit_price + Σ surcharge) × quantity`, Steuer auf den ZEILENBETRAG mit dem Satz des
//    Artikels (die Extras erben den Steuersatz der Position);
//  - `options_snapshot` deterministisch sortiert (sort_order, dann name), als {name, surcharge_cents};
//  - variantenloser Artikel (Standardvariante) bekommt den Aufpreis genauso;
//  - die Einzelpreis-Obergrenze gilt gegen den EFFEKTIVEN Einzelpreis (unit_price + Σ surcharge);
//  - `piece_total` ist derselbe effektive Einzelpreis, nur zur Anzeige: `line_total = piece_total × quantity`;
//  - `item_totals` addiert die Zeilenbeträge je Gericht, in der Reihenfolge des ersten Auftretens.

const onions = { name: 'extra Zwiebeln (erfunden)', surcharge_cents: 100, sort_order: 1 } as const;
const cheese = { name: 'extra Kaese (erfunden)', surcharge_cents: 150, sort_order: 0 } as const;

describe('freezeOrderLines with options', () => {
  it('adds the surcharges to the effective unit price and line_total', () => {
    const line: OrderLineInput = {
      item_name: 'Pizza klein (erfunden)',
      item_number: null,
      variant_name: 'klein',
      quantity: 2,
      unit_price_cents: 795,
      tax_rate: 'standard',
      options: [onions, cheese],
    };
    const frozen = freezeOrderLines([line]);
    const first = frozen.lines[0];
    // effektiver Einzelpreis 795 + 100 + 150 = 1045; Zeile = 1045 × 2 = 2090.
    expect(first?.line_total_cents).toBe(2090);
    // Steuer auf den Zeilenbetrag mit dem Satz des Artikels (half-up, je Zeile).
    expect(first?.tax_cents).toBe(includedTax(2090, 'standard'));
    // Warenwert/Gesamt tragen die Extras ebenfalls (keine Liefergebuehr bei Abholung).
    expect(frozen.subtotal_cents).toBe(2090);
    expect(frozen.total_cents).toBe(2090);
  });

  it('freezes options_snapshot sorted by (sort_order, then name) as {name, surcharge_cents}', () => {
    const line: OrderLineInput = {
      item_name: 'Pizza klein (erfunden)',
      item_number: null,
      variant_name: 'klein',
      quantity: 1,
      unit_price_cents: 795,
      tax_rate: 'standard',
      // Bewusst in „falscher" Reihenfolge eingereicht — der Snapshot muss deterministisch sortiert sein.
      options: [onions, cheese],
    };
    const frozen = freezeOrderLines([line]);
    expect(frozen.lines[0]?.options_snapshot).toEqual([
      { name: 'extra Kaese (erfunden)', surcharge_cents: 150 }, // sort_order 0
      { name: 'extra Zwiebeln (erfunden)', surcharge_cents: 100 }, // sort_order 1
    ]);
  });

  it('applies the surcharge to a variantless item (standard variant, null variant name)', () => {
    const line: OrderLineInput = {
      item_name: 'Cola (erfunden)',
      item_number: null,
      variant_name: null,
      quantity: 3,
      unit_price_cents: 300,
      tax_rate: 'reduced',
      options: [{ name: 'extra Eis (erfunden)', surcharge_cents: 50, sort_order: 0 }],
    };
    const frozen = freezeOrderLines([line]);
    const first = frozen.lines[0];
    // (300 + 50) × 3 = 1050.
    expect(first?.line_total_cents).toBe(1050);
    expect(first?.tax_cents).toBe(includedTax(1050, 'reduced'));
    expect(first?.options_snapshot).toEqual([
      { name: 'extra Eis (erfunden)', surcharge_cents: 50 },
    ]);
  });

  it('a line WITHOUT options is unchanged (regression guard)', () => {
    const line: OrderLineInput = {
      item_name: 'Pizza klein (erfunden)',
      item_number: null,
      variant_name: 'klein',
      quantity: 2,
      unit_price_cents: 795,
      tax_rate: 'standard',
    };
    const frozen = freezeOrderLines([line]);
    expect(frozen.lines[0]?.line_total_cents).toBe(1590);
    expect(frozen.lines[0]?.options_snapshot).toEqual([]);
  });
});

// Die Snapshot-Sortierung muss UMGEBUNGSUNABHAENGIG sein — der
// eingefrorene Snapshot ist ein GoBD-Datensatz und muss auf jedem Rechner/Locale reproduzierbar sein.
// `localeCompare` ohne festes Locale sortiert je nach System verschieden (z. B. Gross/Klein und Umlaute
// case-insensitiv), deshalb ist hier der Code-Point-Vergleich (`<`/`>`) verbindlich: ALLE Grossbuchstaben
// (U+0041..) vor ALLEN Kleinbuchstaben (U+0061..). Der Fall unten trennt die beiden Ordnungen sicher:
// bei gleicher sort_order liefert Code-Point [Extra Käse, extra Zwiebeln, extra käse] ('E'<'e'; dann
// 'Z'=0x5A < 'k'=0x6B), eine Locale-Collation dagegen gruppiert case-/umlaut-insensitiv und stellt
// „extra käse" vor „extra Zwiebeln" (k vor Z). Mit `localeCompare` waere dieser Test rot.
describe('freezeOrderLines — price of one piece', () => {
  const pizza: OrderLineInput = {
    item_name: 'Pizza klein (erfunden)',
    item_number: null,
    variant_name: 'klein',
    quantity: 3,
    unit_price_cents: 795,
    tax_rate: 'standard',
  };

  it('includes the surcharges and leaves out the quantity', () => {
    const [line] = freezeOrderLines([{ ...pizza, options: [onions, cheese] }]).lines;

    expect(line?.unit_price_cents).toBe(795);
    expect(line?.piece_total_cents).toBe(1045);
    expect(line?.line_total_cents).toBe(3135);
  });

  it('is the unit price for a line without extras', () => {
    const [line] = freezeOrderLines([pizza]).lines;

    expect(line?.piece_total_cents).toBe(795);
  });
});

describe('itemTotalsOf', () => {
  const FIRST = '11111111-1111-4111-8111-111111111111';
  const SECOND = '22222222-2222-4222-8222-222222222222';
  const line = (unit: number, quantity: number): OrderLineInput => ({
    item_name: 'Gericht (erfunden)',
    item_number: null,
    variant_name: null,
    quantity,
    unit_price_cents: unit,
    tax_rate: 'standard',
  });

  it('adds the line totals per item, in the order of first appearance', () => {
    const { lines } = freezeOrderLines([line(1000, 2), line(250, 1), line(700, 1)]);

    expect(itemTotalsOf([FIRST, SECOND, FIRST], lines)).toEqual([
      { item_id: FIRST, total_cents: 2700 },
      { item_id: SECOND, total_cents: 250 },
    ]);
  });

  it('adds up to the goods value of the same order', () => {
    const order = freezeOrderLines([line(1000, 2), line(250, 1), line(700, 1)]);

    const totals = itemTotalsOf([FIRST, SECOND, FIRST], order.lines);

    expect(totals.reduce((sum, total) => sum + total.total_cents, 0)).toBe(order.subtotal_cents);
  });

  it('throws when positions and lines do not belong together', () => {
    const { lines } = freezeOrderLines([line(1000, 1)]);

    expect(() => itemTotalsOf([FIRST, SECOND], lines)).toThrow();
  });
});

describe('freezeOrderLines snapshot ordering is locale-independent', () => {
  it('orders equal-sort_order names by code point (uppercase before lowercase), not by locale', () => {
    const line: OrderLineInput = {
      item_name: 'Pizza (erfunden)',
      item_number: null,
      variant_name: 'klein',
      quantity: 1,
      unit_price_cents: 795,
      tax_rate: 'standard',
      options: [
        { name: 'extra Zwiebeln', surcharge_cents: 100, sort_order: 0 },
        { name: 'Extra Käse', surcharge_cents: 150, sort_order: 0 },
        { name: 'extra käse', surcharge_cents: 200, sort_order: 0 },
      ],
    };
    const frozen = freezeOrderLines([line]);
    expect(frozen.lines[0]?.options_snapshot).toEqual([
      { name: 'Extra Käse', surcharge_cents: 150 }, // 'E' = U+0045
      { name: 'extra Zwiebeln', surcharge_cents: 100 }, // 'e'…'Z' = U+005A
      { name: 'extra käse', surcharge_cents: 200 }, // 'e'…'k' = U+006B
    ]);
  });
});

describe('exceedsOrderLimits uses the effective unit price', () => {
  it('a surcharge that pushes the effective unit price over the limit is rejected', () => {
    const line: OrderLineInput = {
      item_name: 'Teurer Artikel (erfunden)',
      item_number: null,
      variant_name: 'gross',
      quantity: 1,
      // Grundpreis knapp unter der Obergrenze, der Aufpreis hebt den effektiven Einzelpreis darueber.
      unit_price_cents: MAX_UNIT_PRICE_CENTS - 10,
      tax_rate: 'standard',
      options: [{ name: 'Luxus-Extra (erfunden)', surcharge_cents: 100, sort_order: 0 }],
    };
    expect(exceedsOrderLimits(freezeOrderLines([line]))).toBe(true);
  });

  it('without the surcharge the same base price is within the limit (control)', () => {
    const line: OrderLineInput = {
      item_name: 'Teurer Artikel (erfunden)',
      item_number: null,
      variant_name: 'gross',
      quantity: 1,
      unit_price_cents: MAX_UNIT_PRICE_CENTS - 10,
      tax_rate: 'standard',
    };
    expect(exceedsOrderLimits(freezeOrderLines([line]))).toBe(false);
  });
});
