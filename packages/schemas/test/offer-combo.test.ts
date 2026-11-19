import { describe, expect, it } from 'vitest';
// Datenform der Kombi-Angebote (ADR 0065, Nachtrag 2026-11-19): das Angebot der Art `combo`, seine Bestandteile, die
// Gerichte ihrer Auswahl und die inklusiven Belaege. `tenant_id` ist eine reine DB-Spalte und steht hier nicht;
// `.strict()` lehnt unbekannte Felder ab. Dieselben Regeln erzwingt die Datenbank per CHECK. Erfundene IDs und Namen.
import {
  IncludedToppingNameSchema,
  normalizeToppingName,
  OfferComboComponentItemSchema,
  OfferComboComponentSchema,
  OfferComboIncludedToppingSchema,
  OfferSchema,
} from '@fluvo/schemas';

const COMBO = {
  id: '88888888-8888-4888-8888-888888888801',
  kind: 'combo',
  name: 'Pizza-Kombi (erfunden)',
  price_cents: 2800,
  weekdays: [5, 6],
  holidays: false,
  order_types: ['delivery', 'pickup'],
  active: true,
  category_id: null,
  size_id: null,
  archived_at: null,
  created_at: '2026-11-19T10:00:00.000Z',
} as const;

const CATEGORY = '88888888-8888-4888-8888-888888888802';
const SIZE = '88888888-8888-4888-8888-888888888803';

const COMPONENT = {
  id: '88888888-8888-4888-8888-888888888804',
  offer_id: COMBO.id,
  sort_order: 0,
  quantity: 2,
  included_topping_count: 4,
  category_id: CATEGORY,
  size_id: SIZE,
  archived_at: null,
} as const;

const COMPONENT_ITEM = {
  id: '88888888-8888-4888-8888-888888888805',
  component_id: COMPONENT.id,
  item_id: '88888888-8888-4888-8888-888888888806',
  size_id: null,
  role: 'exclude',
  archived_at: null,
} as const;

const TOPPING = {
  id: '88888888-8888-4888-8888-888888888807',
  component_id: COMPONENT.id,
  name: 'salami',
  archived_at: null,
} as const;

describe('OfferSchema with kind combo', () => {
  it('accepts a combo without category and size', () => {
    expect(OfferSchema.safeParse(COMBO).success).toBe(true);
  });

  it.each<[string, Record<string, unknown>]>([
    ['a category', { category_id: CATEGORY }],
    ['a category and size', { category_id: CATEGORY, size_id: SIZE }],
    ['an unknown kind', { kind: 'bundle' }],
  ])('rejects a combo with %s', (_case, change) => {
    expect(OfferSchema.safeParse({ ...COMBO, ...change }).success).toBe(false);
  });

  it('names the category when a combo has a selection', () => {
    const parsed = OfferSchema.safeParse({ ...COMBO, category_id: CATEGORY });
    expect(parsed.error?.issues.map((issue) => issue.path.join('.'))).toEqual(['category_id']);
  });
});

describe('OfferComboComponentSchema', () => {
  it('accepts a component by category and size, by category, and as a list', () => {
    expect(OfferComboComponentSchema.safeParse(COMPONENT).success).toBe(true);
    const anySize = { ...COMPONENT, size_id: null, included_topping_count: 0, quantity: 1 };
    expect(OfferComboComponentSchema.safeParse(anySize).success).toBe(true);
    const list = { ...COMPONENT, category_id: null, size_id: null, sort_order: 3 };
    expect(OfferComboComponentSchema.safeParse(list).success).toBe(true);
  });

  it.each<[string, Record<string, unknown>]>([
    ['quantity 0', { quantity: 0 }],
    ['a fractional quantity', { quantity: 1.5 }],
    ['a negative number of included toppings', { included_topping_count: -1 }],
    ['a fractional number of included toppings', { included_topping_count: 0.5 }],
    ['a negative sort order', { sort_order: -1 }],
    ['a size without a category', { category_id: null }],
    ['an unknown field', { tenant_id: CATEGORY }],
  ])('rejects %s', (_case, change) => {
    expect(OfferComboComponentSchema.safeParse({ ...COMPONENT, ...change }).success).toBe(false);
  });
});

describe('OfferComboComponentItemSchema', () => {
  it('accepts an excluded dish and a listed dish in one size', () => {
    expect(OfferComboComponentItemSchema.safeParse(COMPONENT_ITEM).success).toBe(true);
    const listed = { ...COMPONENT_ITEM, role: 'include', size_id: SIZE };
    expect(OfferComboComponentItemSchema.safeParse(listed).success).toBe(true);
  });

  it.each<[string, Record<string, unknown>]>([
    ['an unknown role', { role: 'maybe' }],
    ['a dish that is not an id', { item_id: 'Pizza Nr. 10' }],
    ['an unknown field', { offer_id: COMBO.id }],
  ])('rejects %s', (_case, change) => {
    expect(OfferComboComponentItemSchema.safeParse({ ...COMPONENT_ITEM, ...change }).success).toBe(
      false,
    );
  });
});

// Der Kern vergleicht Belaege nach `trim`, NFC und `toLowerCase`; gespeichert wird genau diese Form, damit der
// eindeutige Index der Datenbank dasselbe als gleich ansieht wie die Rechnung.
describe('normalizeToppingName', () => {
  it.each<[string, string]>([
    ['Salami', 'salami'],
    ['  Peperoni scharf ', 'peperoni scharf'],
    [' Rucola　', 'rucola'],
    ['Käse', 'käse'],
    ['GROẞE OLIVEN', 'große oliven'],
    ['ΣΟΣ', 'σος'],
  ])('turns %j into %j', (raw, normalized) => {
    expect(normalizeToppingName(raw)).toBe(normalized);
  });

  it('keeps a normalized name unchanged', () => {
    for (const raw of ['Salami', 'KÄSE', 'İnci', ' Thunfisch\t']) {
      const once = normalizeToppingName(raw);
      expect(normalizeToppingName(once)).toBe(once);
    }
  });
});

describe('IncludedToppingNameSchema', () => {
  it.each(['salami', 'peperoni scharf', 'käse', 'i̇nci'])('accepts %j', (name) => {
    expect(IncludedToppingNameSchema.safeParse(name).success).toBe(true);
  });

  it.each([
    ['an empty name', ''],
    ['only spaces', '   '],
    ['upper case', 'Salami'],
    ['a leading space', ' salami'],
    ['a trailing tab', 'salami\t'],
    ['a decomposed umlaut', 'käse'],
  ])('rejects %s', (_case, name) => {
    expect(IncludedToppingNameSchema.safeParse(name).success).toBe(false);
  });
});

describe('OfferComboIncludedToppingSchema', () => {
  it('accepts an included topping with a normalized name, also archived', () => {
    expect(OfferComboIncludedToppingSchema.safeParse(TOPPING).success).toBe(true);
    const archived = { ...TOPPING, archived_at: '2026-11-19T11:00:00.000Z' };
    expect(OfferComboIncludedToppingSchema.safeParse(archived).success).toBe(true);
  });

  it.each<[string, Record<string, unknown>]>([
    ['a name that is not normalized', { name: 'Salami' }],
    ['a component that is not an id', { component_id: 'Pizza' }],
    ['an unknown field', { tenant_id: CATEGORY }],
  ])('rejects %s', (_case, change) => {
    expect(OfferComboIncludedToppingSchema.safeParse({ ...TOPPING, ...change }).success).toBe(
      false,
    );
  });
});
