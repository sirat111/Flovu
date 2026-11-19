import { describe, expect, it } from 'vitest';
// Grenze zur Datenbank beim Lesen der Tagespreis-Angebote (ADR 0065 Punkt 3): Was gelesen wird, ist unbekannt und wird
// geprueft. Ein Angebot, das die Pruefung nicht besteht, wirkt nicht — es wird weder geraten noch geworfen, denn ein
// geratener Preis landete auf dem Beleg. Erfundene IDs und Namen.
import { dailyPriceOffersOf } from '../src/offer-reads.js';

const CATEGORY = '00000000-0000-4000-8000-0000000000c1';
const SIZE = '00000000-0000-4000-8000-000000000028';
const ITEM = '00000000-0000-4000-8000-0000000000b1';

const ROW = {
  id: '00000000-0000-4000-8000-0000000000f1',
  kind: 'daily_price',
  name: 'Pizzatag (erfunden)',
  price_cents: 700,
  weekdays: [1],
  holidays: false,
  order_types: ['delivery', 'pickup', 'takeaway'],
  active: true,
  category_id: CATEGORY,
  size_id: SIZE,
  archived_at: null,
  items: [{ item_id: ITEM, size_id: null, role: 'exclude', archived_at: null }],
};

describe('dailyPriceOffersOf', () => {
  it('keeps a well-formed offer with its entries unchanged', () => {
    expect(dailyPriceOffersOf([ROW])).toEqual([ROW]);
  });

  it.each<[string, Record<string, unknown>]>([
    ['an unknown kind', { kind: 'combo' }],
    ['a blank name', { name: ' ' }],
    ['a price of zero', { price_cents: 0 }],
    ['a fractional price', { price_cents: 699.5 }],
    ['a weekday listed twice', { weekdays: [1, 1] }],
    ['no order type', { order_types: [] }],
    ['a size without a category', { category_id: null }],
    [
      'an unknown entry role',
      { items: [{ item_id: ITEM, size_id: null, role: 'other', archived_at: null }] },
    ],
    ['an unexpected column', { tenant_id: CATEGORY }],
  ])('drops an offer with %s and keeps the others', (_label, change) => {
    const other = { ...ROW, id: '00000000-0000-4000-8000-0000000000f2' };
    expect(dailyPriceOffersOf([{ ...ROW, ...change }, other])).toEqual([other]);
  });

  it('keeps an offer whose timestamps come as UTC ISO text, as the read normalizes them', () => {
    const archived = '2026-11-01T10:00:00.000Z';
    const row = {
      ...ROW,
      archived_at: archived,
      items: [{ item_id: ITEM, size_id: null, role: 'exclude', archived_at: archived }],
    };
    expect(dailyPriceOffersOf([row])).toEqual([row]);
  });

  it('drops a row that is not an object', () => {
    expect(dailyPriceOffersOf([null, 'Pizzatag'])).toEqual([]);
  });
});
