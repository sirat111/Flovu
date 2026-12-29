import { describe, expect, it } from 'vitest';
// Oeffentliche Karte fuer die Website (ADR 0078 Punkt 5 und 6): Kategorien → Artikel mit Beschreibung,
// Allergenen und „momentan aus" → Groessen mit Preis in Cent → Extras mit Aufpreis je Groesse → Pflicht-Auswahl mit
// Aufpreis (ADR 0055). Keine internen
// Felder; jede Form ist `.strict()`. Jede Ablehnung wird gegen dieselbe, sonst gueltige Karte geprueft, damit
// sie an der einen Aenderung liegt und nicht an einer Pruefung, die alles ablehnt. Erfundene Testdaten.
import { PublicMenuSchema } from '@fluvo/schemas/site';

const id = (n: number) => `66666666-6666-4666-8666-${String(n).padStart(12, '0')}`;

const SMALL = { id: id(11), name: 'klein', price_cents: 750 };
const LARGE = { id: id(12), name: 'groß', price_cents: 1050 };
const CHEESE = {
  name: 'Extra Käse (erfunden)',
  surcharges: [
    { variant_id: SMALL.id, surcharge_cents: 100 },
    { variant_id: LARGE.id, surcharge_cents: 150 },
  ],
};
const PIZZA = {
  name: 'Pizza Margherita (erfunden)',
  item_number: '23',
  description: 'Mit Tomaten vom Testfeld (erfunden)',
  allergens: ['gluten', 'milk'],
  available: true,
  variants: [SMALL, LARGE],
  options: [CHEESE],
  choice_groups: [],
};
const TONNO = {
  name: 'Pizza Tonno (erfunden)',
  item_number: null,
  description: null,
  allergens: [],
  available: false,
  variants: [{ id: id(13), name: 'Standard', price_cents: 1100 }],
  options: [],
  choice_groups: [],
};
// Pflicht-Auswahl (ADR 0055): nur angezeigt, deshalb ohne Kennungen.
const DOUGH = {
  name: 'Teig (erfunden)',
  choices: [
    { name: 'dünn', surcharge_cents: 0 },
    { name: 'dick', surcharge_cents: 50 },
  ],
};
const CALZONE = {
  ...TONNO,
  name: 'Calzone (erfunden)',
  available: true,
  choice_groups: [
    DOUGH,
    { name: 'Füllung (erfunden)', choices: [{ name: 'Spinat', surcharge_cents: 0 }] },
  ],
};
const choiceNamed = (n: number) => ({ name: `Wahl ${n} (erfunden)`, surcharge_cents: 0 });
const groupNamed = (n: number) => ({ name: `Gruppe ${n} (erfunden)`, choices: [choiceNamed(1)] });
const MENU = {
  categories: [{ name: 'Pizza (erfunden)', items: [PIZZA, TONNO] }],
};

function withItem(item: unknown) {
  return { categories: [{ name: 'Pizza (erfunden)', items: [item] }] };
}

function expectRejectedAgainstValid(valid: unknown, changed: unknown) {
  expect(PublicMenuSchema.safeParse(valid).success).toBe(true);
  expect(PublicMenuSchema.safeParse(changed).success).toBe(false);
}

describe('PublicMenuSchema', () => {
  it('accepts categories with items, sizes, extras priced per size, allergens and descriptions', () => {
    const parsed = PublicMenuSchema.safeParse(MENU);
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual(MENU);
  });

  it('accepts a menu without categories', () => {
    expect(PublicMenuSchema.safeParse({ categories: [] }).success).toBe(true);
  });

  it('accepts an item without description, number or allergens that is switched off', () => {
    expect(PublicMenuSchema.safeParse(withItem(TONNO)).success).toBe(true);
  });

  it.each([
    ['the tenant id on the menu', { ...MENU, tenant_id: id(1) }],
    ['the list of badly maintained items', { ...MENU, incomplete: [] }],
    [
      'an id on a category',
      { categories: [{ id: id(100), name: 'Pizza (erfunden)', items: [PIZZA] }] },
    ],
    [
      'a sort field on a category',
      { categories: [{ name: 'Pizza (erfunden)', sort_order: 0, items: [PIZZA] }] },
    ],
    ['the tax rate on an item', withItem({ ...PIZZA, tax_rate: 'standard' })],
    ['the archive mark on an item', withItem({ ...PIZZA, archived_at: null })],
    ['the tenant id on an item', withItem({ ...PIZZA, tenant_id: id(1) })],
    ['an id on an item', withItem({ ...PIZZA, id: id(1) })],
    ['the category id on an item', withItem({ ...PIZZA, category_id: id(100) })],
    [
      'the archive mark on an extra',
      withItem({ ...PIZZA, options: [{ ...CHEESE, archived_at: null }] }),
    ],
    ['an id on an extra', withItem({ ...PIZZA, options: [{ ...CHEESE, id: id(21) }] })],
    [
      'a sort field on a size',
      withItem({ ...PIZZA, variants: [{ ...SMALL, sort_order: 0 }, LARGE] }),
    ],
    ['the removable ingredients of an item', withItem({ ...PIZZA, ingredients: [] })],
    ['additives, which the menu does not record (Q88)', withItem({ ...PIZZA, additives: [] })],
  ])('rejects %s', (_name, changed) => {
    expectRejectedAgainstValid(MENU, changed);
  });

  it.each([
    ['negative cents', -1],
    ['fractional cents', 7.5],
    ['euros as text', '7,50'],
    ['a missing price', undefined],
  ])('rejects a size price given as %s', (_name, price) => {
    const changed = withItem({ ...PIZZA, variants: [{ ...SMALL, price_cents: price }, LARGE] });
    expectRejectedAgainstValid(withItem(PIZZA), changed);
  });

  it.each([
    ['negative cents', -1],
    ['fractional cents', 0.5],
  ])('rejects a surcharge given as %s', (_name, surcharge) => {
    const changed = withItem({
      ...PIZZA,
      options: [{ ...CHEESE, surcharges: [{ variant_id: SMALL.id, surcharge_cents: surcharge }] }],
    });
    expectRejectedAgainstValid(withItem(PIZZA), changed);
  });

  it('rejects an allergen outside the fourteen of the LMIV', () => {
    expectRejectedAgainstValid(
      withItem(PIZZA),
      withItem({ ...PIZZA, allergens: ['gluten', 'glitter'] }),
    );
  });

  it('rejects the same allergen twice', () => {
    expectRejectedAgainstValid(
      withItem(PIZZA),
      withItem({ ...PIZZA, allergens: ['milk', 'milk'] }),
    );
  });

  it('rejects a surcharge for a size the item does not have', () => {
    const changed = withItem({
      ...PIZZA,
      options: [{ ...CHEESE, surcharges: [{ variant_id: id(99), surcharge_cents: 100 }] }],
    });
    expectRejectedAgainstValid(withItem(PIZZA), changed);
  });

  it('rejects a second surcharge for the same size', () => {
    const changed = withItem({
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
    });
    expectRejectedAgainstValid(withItem(PIZZA), changed);
  });

  it.each([
    ['an item without sizes', withItem({ ...PIZZA, variants: [], options: [] })],
    ['the same size twice', withItem({ ...PIZZA, variants: [SMALL, SMALL], options: [] })],
    ['an empty item name', withItem({ ...PIZZA, name: '' })],
    ['an empty description', withItem({ ...PIZZA, description: '' })],
    ['an empty item number', withItem({ ...PIZZA, item_number: '' })],
    ['a category without items', { categories: [{ name: 'Leer (erfunden)', items: [] }] }],
  ])('rejects %s', (_name, changed) => {
    expectRejectedAgainstValid(MENU, changed);
  });

  it('rejects a description of nothing but whitespace', () => {
    expectRejectedAgainstValid(
      withItem(PIZZA),
      withItem({ ...PIZZA, description: ' \n\t\u00a0 ' }),
    );
  });

  it('accepts required choices with their surcharges', () => {
    const parsed = PublicMenuSchema.safeParse(withItem(CALZONE));
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual(withItem(CALZONE));
  });

  it('accepts the most groups and choices the order desk allows', () => {
    const choices = Array.from({ length: 20 }, (_, n) => choiceNamed(n));
    const groups = Array.from({ length: 5 }, (_, n) => ({ ...groupNamed(n), choices }));
    expect(
      PublicMenuSchema.safeParse(withItem({ ...CALZONE, choice_groups: groups })).success,
    ).toBe(true);
  });

  it.each([
    [
      'an item without the field for required choices',
      (() => {
        const { choice_groups: _left, ...rest } = CALZONE;
        return rest;
      })(),
    ],
    ['a group without choices', { ...CALZONE, choice_groups: [{ ...DOUGH, choices: [] }] }],
    ['a group without a name', { ...CALZONE, choice_groups: [{ ...DOUGH, name: '' }] }],
    [
      'a choice without a name',
      { ...CALZONE, choice_groups: [{ ...DOUGH, choices: [{ name: '', surcharge_cents: 0 }] }] },
    ],
    [
      'a negative choice surcharge',
      {
        ...CALZONE,
        choice_groups: [{ ...DOUGH, choices: [{ name: 'dick', surcharge_cents: -1 }] }],
      },
    ],
    [
      'a fractional choice surcharge',
      {
        ...CALZONE,
        choice_groups: [{ ...DOUGH, choices: [{ name: 'dick', surcharge_cents: 0.5 }] }],
      },
    ],
    ['an id on a group', { ...CALZONE, choice_groups: [{ ...DOUGH, id: id(31) }] }],
    [
      'an id on a choice',
      {
        ...CALZONE,
        choice_groups: [{ ...DOUGH, choices: [{ id: id(32), name: 'dick', surcharge_cents: 50 }] }],
      },
    ],
    ['a sort field on a group', { ...CALZONE, choice_groups: [{ ...DOUGH, sort_order: 0 }] }],
    [
      'more groups than the order desk allows',
      { ...CALZONE, choice_groups: Array.from({ length: 6 }, (_, n) => groupNamed(n)) },
    ],
    [
      'more choices in a group than the order desk allows',
      {
        ...CALZONE,
        choice_groups: [
          { ...DOUGH, choices: Array.from({ length: 21 }, (_, n) => choiceNamed(n)) },
        ],
      },
    ],
    // Die Datenbank fuehrt jeden Namen je Gericht bzw. Gruppe nur einmal, ohne Gross/klein (Migration 0032).
    [
      'the same group name twice in one item',
      { ...CALZONE, choice_groups: [DOUGH, { ...DOUGH, name: 'TEIG (erfunden)' }] },
    ],
    [
      'the same choice name twice in one group',
      {
        ...CALZONE,
        choice_groups: [
          {
            ...DOUGH,
            choices: [
              { name: 'dick', surcharge_cents: 50 },
              { name: 'Dick', surcharge_cents: 60 },
            ],
          },
        ],
      },
    ],
  ])('rejects %s', (_name, item) => {
    expectRejectedAgainstValid(withItem(CALZONE), withItem(item));
  });

  // Ohne jeden Aufpreis ist ein Extra bei keiner Groesse bestellbar (`price_missing` im Kern).
  it('rejects an extra without a surcharge for any size', () => {
    expectRejectedAgainstValid(
      withItem(PIZZA),
      withItem({ ...PIZZA, options: [{ ...CHEESE, surcharges: [] }] }),
    );
  });
});
