import { describe, expect, it } from 'vitest';
// Speisekarte zum Bestellen und Artikelsuche fuer die Annahme: Kategorien → Artikel → Groessen →
// Extras mit Aufpreis je Groesse. Ohne Allergene und Beschreibung (Q17). Der Suchbegriff
// steht nur im POST-Body (ADR 0038). Jede Form ist `.strict()`.
import {
  MenuItemSuggestionSchema,
  MenuSearchBodySchema,
  MenuSearchResponseSchema,
  OrderingMenuSchema,
} from '@fluvo/schemas';

const id = (n: number) => `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`;

const SMALL = { id: id(11), name: 'klein', price_cents: 750 };
const LARGE = { id: id(12), name: 'groß', price_cents: 1050 };
const CHEESE = {
  id: id(21),
  name: 'Extra Käse (erfunden)',
  surcharges: [
    { variant_id: SMALL.id, surcharge_cents: 100 },
    { variant_id: LARGE.id, surcharge_cents: 150 },
  ],
};
const PIZZA = {
  id: id(1),
  item_number: '23',
  name: 'Pizza Margherita (erfunden)',
  available: true,
  variants: [SMALL, LARGE],
  options: [CHEESE],
  ingredients: [],
};
const MENU = {
  categories: [{ id: id(100), name: 'Pizza (erfunden)', items: [PIZZA] }],
  incomplete: [],
};

function withItem(item: unknown) {
  return { categories: [{ id: id(100), name: 'Pizza (erfunden)', items: [item] }], incomplete: [] };
}

describe('OrderingMenuSchema', () => {
  it('accepts categories with items, sizes and extras priced per size', () => {
    expect(OrderingMenuSchema.safeParse(MENU).success).toBe(true);
  });

  it('accepts an item that is switched off, without a number and an extra without any price', () => {
    const item = {
      ...PIZZA,
      item_number: null,
      available: false,
      options: [{ ...CHEESE, surcharges: [] }],
    };
    expect(OrderingMenuSchema.safeParse(withItem(item)).success).toBe(true);
  });

  it('lists incomplete items by id and reason only', () => {
    const incomplete = [
      { item_id: id(9), problem: 'no_size' },
      { item_id: id(8), problem: 'invalid_item' },
      { item_id: PIZZA.id, option_id: CHEESE.id, problem: 'surcharge_missing' },
      { item_id: PIZZA.id, option_id: id(22), problem: 'invalid_option' },
      { item_id: id(7), category_id: id(101), problem: 'invalid_category' },
    ];
    expect(OrderingMenuSchema.safeParse({ ...MENU, incomplete }).success).toBe(true);
    for (const entry of [
      { item_id: id(9) },
      { item_id: id(9), problem: 'no_size', name: 'Pizza (erfunden)' },
      { item_id: id(9), problem: 'unknown' },
      { item_id: PIZZA.id, problem: 'surcharge_missing' },
      { item_id: PIZZA.id, problem: 'invalid_option' },
      { item_id: id(7), problem: 'invalid_category' },
      { item_id: PIZZA.id, category_id: id(100), problem: 'invalid_category' },
    ]) {
      expect(OrderingMenuSchema.safeParse({ ...MENU, incomplete: [entry] }).success).toBe(false);
    }
  });

  it('keeps the item number as stored, without trimming it', () => {
    const parsed = OrderingMenuSchema.parse(withItem({ ...PIZZA, item_number: '23a' }));
    expect(parsed.categories[0]?.items[0]?.item_number).toBe('23a');
    expect(OrderingMenuSchema.safeParse(withItem({ ...PIZZA, item_number: '' })).success).toBe(
      false,
    );
  });

  it.each([
    [
      'a category without items',
      { categories: [{ id: id(100), name: 'Leer', items: [] }], incomplete: [] },
    ],
    [
      'the same category twice',
      {
        categories: [
          { id: id(100), name: 'Pizza (erfunden)', items: [PIZZA] },
          { id: id(100), name: 'Pizza (erfunden)', items: [{ ...PIZZA, id: id(2) }] },
        ],
        incomplete: [],
      },
    ],
    [
      'the same item in two categories',
      {
        categories: [
          { id: id(100), name: 'Pizza (erfunden)', items: [PIZZA] },
          { id: id(101), name: 'Mehr (erfunden)', items: [PIZZA] },
        ],
        incomplete: [],
      },
    ],
    [
      'a listed item that is also left out',
      { ...MENU, incomplete: [{ item_id: PIZZA.id, problem: 'invalid_item' }] },
    ],
    [
      'the same incomplete entry twice',
      {
        ...MENU,
        incomplete: [
          { item_id: id(9), problem: 'no_size' },
          { item_id: id(9), problem: 'no_size' },
        ],
      },
    ],
    ['the same size twice', withItem({ ...PIZZA, variants: [SMALL, SMALL] })],
    ['the same extra twice', withItem({ ...PIZZA, options: [CHEESE, CHEESE] })],
  ])('rejects %s', (_name, menu) => {
    expect(OrderingMenuSchema.safeParse(menu).success).toBe(false);
  });

  it('tells a surcharge for a foreign size apart from a second surcharge for the same size', () => {
    const messageOf = (surcharges: unknown) => {
      const parsed = OrderingMenuSchema.safeParse(
        withItem({ ...PIZZA, options: [{ ...CHEESE, surcharges }] }),
      );
      return parsed.success ? undefined : parsed.error.issues[0]?.message;
    };
    const foreign = messageOf([{ variant_id: id(99), surcharge_cents: 100 }]);
    const twice = messageOf([
      { variant_id: SMALL.id, surcharge_cents: 100 },
      { variant_id: SMALL.id, surcharge_cents: 120 },
    ]);
    expect(foreign).toBeDefined();
    expect(twice).toBeDefined();
    expect(foreign).not.toBe(twice);
  });

  it.each([
    ['an item without sizes', { ...PIZZA, variants: [] }],
    ['negative cents', { ...PIZZA, variants: [{ ...SMALL, price_cents: -1 }] }],
    ['fractional cents', { ...PIZZA, variants: [{ ...SMALL, price_cents: 7.5 }] }],
    [
      'a surcharge for a size of another item',
      {
        ...PIZZA,
        options: [{ ...CHEESE, surcharges: [{ variant_id: id(99), surcharge_cents: 100 }] }],
      },
    ],
    [
      'two surcharges for the same size',
      {
        ...PIZZA,
        options: [
          {
            ...CHEESE,
            surcharges: [
              { variant_id: SMALL.id, surcharge_cents: 100 },
              { variant_id: SMALL.id, surcharge_cents: 120 },
            ],
          },
        ],
      },
    ],
    ['allergens', { ...PIZZA, allergens: ['gluten'] }],
    ['a description', { ...PIZZA, description: 'Mit Basilikum (erfunden)' }],
    ['the tax rate', { ...PIZZA, tax_rate: 'standard' }],
    ['an empty name', { ...PIZZA, name: '' }],
  ])('rejects %s', (_name, item) => {
    expect(OrderingMenuSchema.safeParse(withItem(item)).success).toBe(false);
  });
});

describe('MenuSearchBodySchema', () => {
  it('trims the query and keeps up to 50 characters', () => {
    expect(MenuSearchBodySchema.parse({ query: '  Marg  ' })).toEqual({ query: 'Marg' });
    expect(MenuSearchBodySchema.safeParse({ query: 'x'.repeat(50) }).success).toBe(true);
  });

  it('limits the raw length before looking at the characters', () => {
    const padded = (spaces: number) => ({ query: `${' '.repeat(spaces)}Marg` });
    expect(MenuSearchBodySchema.safeParse(padded(196)).success).toBe(true);
    expect(MenuSearchBodySchema.safeParse(padded(197)).success).toBe(false);
  });

  it.each([
    ['an empty query', { query: '' }],
    ['only spaces', { query: '   ' }],
    ['51 characters', { query: 'x'.repeat(51) }],
    ['a control character', { query: 'Mar\u0007g' }],
    ['a line break', { query: 'Mar\ng' }],
    ['a format character', { query: 'Mar\u200bg' }],
    ['a bidi override', { query: '\u202eMarg' }],
    ['a foreign field', { query: 'Marg', tenant_id: id(1) }],
    ['a number instead of text', { query: 23 }],
  ])('rejects %s', (_name, body) => {
    expect(MenuSearchBodySchema.safeParse(body).success).toBe(false);
  });
});

describe('MenuSearchResponseSchema', () => {
  it('carries suggestions with id, name and number only', () => {
    const suggestion = {
      item_id: id(1),
      name: 'Pizza Margherita (erfunden)',
      item_number: '23',
      available: false,
    };
    const withoutAvailable = {
      item_id: suggestion.item_id,
      name: suggestion.name,
      item_number: suggestion.item_number,
    };
    expect(MenuItemSuggestionSchema.safeParse(withoutAvailable).success).toBe(false);
    expect(MenuItemSuggestionSchema.safeParse(suggestion).success).toBe(true);
    expect(MenuSearchResponseSchema.safeParse({ suggestions: [suggestion] }).success).toBe(true);
    expect(
      MenuSearchResponseSchema.safeParse({ suggestions: [{ ...suggestion, price_cents: 750 }] })
        .success,
    ).toBe(false);
  });
});

describe('menu read schemas accept every id that PostgreSQL stores as uuid', () => {
  // Ohne RFC-Version und -Variante: Postgres nimmt sie an, eine strenge uuid-Pruefung nicht.
  const plain = (n: number) => `11111111-1111-1111-1111-${String(n).padStart(12, '0')}`;

  it('accepts such ids on every level of the menu and in incomplete entries', () => {
    const size = { id: plain(2), name: 'klein', price_cents: 750 };
    const menu = {
      categories: [
        {
          id: plain(1),
          name: 'Pizza (erfunden)',
          items: [
            {
              id: plain(3),
              item_number: null,
              name: 'Pizza (erfunden)',
              available: true,
              variants: [size],
              options: [
                {
                  id: plain(4),
                  name: 'Extra (erfunden)',
                  surcharges: [{ variant_id: size.id, surcharge_cents: 50 }],
                },
              ],
              ingredients: [],
            },
          ],
        },
      ],
      incomplete: [
        { item_id: plain(5), problem: 'no_size' },
        { item_id: plain(3), option_id: plain(6), problem: 'invalid_option' },
        { item_id: plain(7), category_id: plain(8), problem: 'invalid_category' },
      ],
    };
    expect(OrderingMenuSchema.safeParse(menu).success).toBe(true);
    expect(
      MenuSearchResponseSchema.safeParse({
        suggestions: [
          { item_id: plain(3), name: 'Pizza (erfunden)', item_number: null, available: true },
        ],
      }).success,
    ).toBe(true);
  });
});
