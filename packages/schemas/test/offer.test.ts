import { describe, expect, it } from 'vitest';
// Datenform eines Angebots und seiner Gerichte (ADR 0065 Punkt 2). `tenant_id` ist eine reine DB-Spalte und steht hier
// nicht; `.strict()` lehnt unbekannte Felder ab. Dieselben Regeln erzwingt die Datenbank per CHECK.
import {
  DailyPriceOfferSchema,
  isBelowListPrice,
  OfferItemSchema,
  OfferSchema,
  OfferSnapshotSchema,
} from '@fluvo/schemas';

const OFFER = {
  id: '77777777-7777-4777-8777-777777777771',
  kind: 'daily_price',
  name: 'Pizzatag (erfunden)',
  price_cents: 700,
  weekdays: [1],
  holidays: false,
  order_types: ['delivery', 'pickup'],
  active: true,
  category_id: '77777777-7777-4777-8777-777777777772',
  size_id: '77777777-7777-4777-8777-777777777773',
  archived_at: null,
  created_at: '2026-11-16T10:00:00.000Z',
} as const;

const OFFER_ITEM = {
  id: '77777777-7777-4777-8777-777777777774',
  offer_id: OFFER.id,
  item_id: '77777777-7777-4777-8777-777777777775',
  size_id: null,
  role: 'exclude',
  archived_at: null,
} as const;

describe('OfferSchema', () => {
  it('accepts a daily price for a category and size', () => {
    expect(OfferSchema.safeParse(OFFER).success).toBe(true);
  });

  it('accepts a daily price as a list of dishes, every day, archived', () => {
    const row = {
      ...OFFER,
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      order_types: ['delivery', 'pickup', 'takeaway'],
      category_id: null,
      size_id: null,
      archived_at: '2026-11-17T10:00:00.000Z',
    };
    expect(OfferSchema.safeParse(row).success).toBe(true);
  });

  it.each<[string, Record<string, unknown>]>([
    ['weekday 7', { weekdays: [7] }],
    ['weekday -1', { weekdays: [-1] }],
    ['no weekday', { weekdays: [] }],
    ['a weekday twice', { weekdays: [3, 3] }],
    ['no order type', { order_types: [] }],
    ['an unknown order type', { order_types: ['dine_in'] }],
    ['an order type twice', { order_types: ['pickup', 'pickup'] }],
    ['price 0', { price_cents: 0 }],
    ['a negative price', { price_cents: -1 }],
    ['a price with a fraction of a cent', { price_cents: 699.5 }],
    ['an unknown kind', { kind: 'bundle' }],
    ['a blank name', { name: '  ' }],
    ['a size without a category', { category_id: null }],
    ['an unknown field', { tenant_id: OFFER.id }],
  ])('rejects %s', (_case, change) => {
    expect(OfferSchema.safeParse({ ...OFFER, ...change }).success).toBe(false);
  });

  // Wie die Wochentage bei sieben endet die Liste der Bestellarten bei deren Zahl: Eine laengere Liste ist zu lang,
  // bevor die Pruefung auf Doppelte sie ueberhaupt durchgeht.
  it.each<[string, Record<string, unknown>, string]>([
    ['order types', { order_types: ['delivery', 'pickup', 'takeaway', 'pickup'] }, 'order_types'],
    ['weekdays', { weekdays: [0, 1, 2, 3, 4, 5, 6, 0] }, 'weekdays'],
  ])('caps the %s at their number', (_case, change, field) => {
    const parsed = OfferSchema.safeParse({ ...OFFER, ...change });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => [issue.path.join('.'), issue.code])).toContainEqual([
      field,
      'too_big',
    ]);
  });
});

// Ein Angebot gilt an seinen Wochentagen oder, mit `holidays`, zusaetzlich an eingetragenen Feiertagen (ADR 0065,
// Variante B). Ohne Wochentag nur mit Feiertagen, wie `offers_days_ck`.
describe('offer days: weekdays or holidays', () => {
  const RULE = {
    id: OFFER.id,
    kind: 'daily_price',
    name: OFFER.name,
    price_cents: 700,
    weekdays: [1],
    holidays: false,
    order_types: ['pickup'],
    active: true,
    category_id: OFFER.category_id,
    size_id: OFFER.size_id,
    archived_at: null,
    items: [],
  };

  it.each<[string, { readonly safeParse: (value: unknown) => { success: boolean } }, object]>([
    ['OfferSchema', OfferSchema, OFFER],
    ['DailyPriceOfferSchema', DailyPriceOfferSchema, RULE],
  ])('%s accepts holidays only, weekdays only and both', (_name, schema, base) => {
    expect(schema.safeParse({ ...base, weekdays: [], holidays: true }).success).toBe(true);
    expect(schema.safeParse({ ...base, weekdays: [0], holidays: false }).success).toBe(true);
    expect(schema.safeParse({ ...base, weekdays: [0], holidays: true }).success).toBe(true);
  });

  it.each<[string, { readonly safeParse: (value: unknown) => { success: boolean } }, object]>([
    ['OfferSchema', OfferSchema, OFFER],
    ['DailyPriceOfferSchema', DailyPriceOfferSchema, RULE],
  ])(
    '%s rejects neither weekdays nor holidays, and a missing holidays field',
    (_n, schema, base) => {
      expect(schema.safeParse({ ...base, weekdays: [], holidays: false }).success).toBe(false);
      const { holidays: _holidays, ...withoutHolidays } = { ...base, holidays: true };
      expect(schema.safeParse(withoutHolidays).success).toBe(false);
    },
  );

  it('names the weekdays when an offer has no day at all', () => {
    const parsed = OfferSchema.safeParse({ ...OFFER, weekdays: [], holidays: false });
    expect(parsed.error?.issues.map((issue) => issue.path.join('.'))).toEqual(['weekdays']);
  });
});

// Ein Name zaehlt wie in der Datenbank (`btrim(name) <> ''`, Migrationen 0041 und 0042): Er besteht nicht nur aus
// Leerzeichen U+0020. Andere Leerraum-Zeichen zaehlen als Inhalt, und zugeschnitten wird nicht, damit eine Kopie
// wortgleich bleibt.
describe('offer name agrees with the database', () => {
  const SNAPSHOT = {
    offer_id: OFFER.id,
    name: 'Pizzatag (erfunden)',
    list_price_cents: 900,
  };

  it.each(['	', ' Pizzatag (erfunden) ', ' '])('accepts %j unchanged', (name) => {
    expect(OfferSchema.parse({ ...OFFER, name }).name).toBe(name);
    expect(OfferSnapshotSchema.parse({ ...SNAPSHOT, name }).name).toBe(name);
  });

  it.each(['', ' ', '   '])('rejects %j', (name) => {
    expect(OfferSchema.safeParse({ ...OFFER, name }).success).toBe(false);
    expect(OfferSnapshotSchema.safeParse({ ...SNAPSHOT, name }).success).toBe(false);
  });
});

// Ein Angebot wirkt nur unter dem Kartenpreis (ADR 0065 Punkt 3), wie `order_items_offer_price_ck`.
describe('isBelowListPrice', () => {
  it.each<[number, number, boolean]>([
    [700, 900, true],
    [899, 900, true],
    [900, 900, false],
    [950, 900, false],
  ])('offer price %i at menu price %i: %s', (unit, list, expected) => {
    expect(isBelowListPrice(unit, list)).toBe(expected);
  });
});

describe('OfferItemSchema', () => {
  it('accepts an excluded dish and an included dish in one size', () => {
    expect(OfferItemSchema.safeParse(OFFER_ITEM).success).toBe(true);
    const included = { ...OFFER_ITEM, role: 'include', size_id: OFFER.size_id };
    expect(OfferItemSchema.safeParse(included).success).toBe(true);
  });

  it.each<[string, Record<string, unknown>]>([
    ['an unknown role', { role: 'maybe' }],
    ['a dish that is not an id', { item_id: 'Pizza Nr. 10' }],
    ['an unknown field', { tenant_id: OFFER.id }],
  ])('rejects %s', (_case, change) => {
    expect(OfferItemSchema.safeParse({ ...OFFER_ITEM, ...change }).success).toBe(false);
  });
});
