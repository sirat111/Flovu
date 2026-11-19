import { describe, expect, it } from 'vitest';
import { frozenOfferOf } from '../src/order-revision-write.js';

// Der Angebotsstand einer gespeicherten Position wird beim Lesen einmal aus den drei Spalten gebildet und geprueft
// (ADR 0065 Punkt 4). Was die Datenbank verbietet, ist beim Lesen eine verletzte Invariante: Es wird geworfen, mit
// festem Text ohne Inhalte der Zeile. Erfundene Testdaten.

type Columns = Parameters<typeof frozenOfferOf>[0];

const OFFER_ID = '0ffe0000-0000-4000-8000-000000000001';
const complete: Columns = {
  offer_id: OFFER_ID,
  offer_name_snapshot: 'Pizzatag (erfunden)',
  list_price_cents: 900,
  unit_price_cents: 700,
  combo_group_no: null,
};

describe('frozenOfferOf', () => {
  it('reads a line without an offer as null', () => {
    expect(
      frozenOfferOf({
        offer_id: null,
        offer_name_snapshot: null,
        list_price_cents: null,
        unit_price_cents: 900,
        combo_group_no: null,
      }),
    ).toBeNull();
  });

  it('reads a complete offer snapshot as one value', () => {
    expect(frozenOfferOf(complete)).toEqual({
      offer_id: OFFER_ID,
      name: 'Pizzatag (erfunden)',
      list_price_cents: 900,
    });
  });

  // Die Datenbank laesst jeden Namen zu, der nicht nur aus Leerzeichen besteht; beim Lesen gilt dieselbe Regel.
  it('reads a name of a tab like the database accepts it', () => {
    expect(frozenOfferOf({ ...complete, offer_name_snapshot: '	' })?.name).toBe('	');
  });

  it('reads a menu price delivered as text', () => {
    expect(frozenOfferOf({ ...complete, list_price_cents: '900' })?.list_price_cents).toBe(900);
  });

  it.each<[string, Partial<Columns>]>([
    ['only the offer id', { offer_name_snapshot: null, list_price_cents: null }],
    ['no name', { offer_name_snapshot: null }],
    ['no menu price', { list_price_cents: null }],
    ['no offer id', { offer_id: null }],
    ['a blank name', { offer_name_snapshot: '   ' }],
    ['an offer id that is no uuid', { offer_id: 'pizzatag' }],
    ['an offer price equal to the menu price', { unit_price_cents: 900 }],
    ['an offer price above the menu price', { unit_price_cents: 950 }],
  ])('throws on a line with %s, without its contents', (_case, change) => {
    const row: Columns = { ...complete, ...change };
    // Neutral gefasst: Schreib- und Lese-Weg nutzen dieselbe Pruefung.
    expect(() => frozenOfferOf(row)).toThrowError(
      /^order line: offer snapshot invalid \(invariant\)$/,
    );
    let message = '';
    try {
      frozenOfferOf(row);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    for (const value of [OFFER_ID, 'Pizzatag', 'pizzatag', '900', '950', '700']) {
      expect(message).not.toContain(value);
    }
  });
});
