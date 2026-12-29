import { describe, expect, it } from 'vitest';
// Oeffentliche Karte fuer die Website (ADR 0078 Punkt 5 und 6, ADR 0081 Punkt 4): Kategorien → Artikel mit
// Beschreibung, Allergenen und „momentan aus" → Groessen mit Preis in Cent → Extras mit Aufpreis je Groesse →
// Pflicht-Auswahl mit Aufpreis (ADR 0055). Dazu, was eine Bestellung braucht: die Kennungen von Gericht, Groesse,
// Extra, Wahlgruppe und Wahl, die Liefergebiete mit Gebuehr und Mindestbestellwert und der Oeffnungszustand mit der
// Zeitzone des Restaurants. Keine weiteren internen Felder; jede Form ist `.strict()`. Jede Ablehnung wird gegen
// dieselbe, sonst gueltige Karte geprueft, damit sie an der einen Aenderung liegt und nicht an einer Pruefung, die
// alles ablehnt. Erfundene Testdaten.
import { PublicDeliveryAreaSchema, PublicMenuSchema } from '@fluvo/schemas/site';

const id = (n: number) => `66666666-6666-4666-8666-${String(n).padStart(12, '0')}`;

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
const ONION = {
  id: id(22),
  name: 'Zwiebeln (erfunden)',
  surcharges: [{ variant_id: SMALL.id, surcharge_cents: 80 }],
};
const PIZZA = {
  id: id(1),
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
  id: id(2),
  name: 'Pizza Tonno (erfunden)',
  item_number: null,
  description: null,
  allergens: [],
  available: false,
  variants: [{ id: id(13), name: 'Standard', price_cents: 1100 }],
  options: [],
  choice_groups: [],
};
// Pflicht-Auswahl (ADR 0055): mit den Kennungen, die eine Bestellung als `choice_ids` schickt.
const DOUGH = {
  id: id(31),
  name: 'Teig (erfunden)',
  choices: [
    { id: id(32), name: 'dünn', surcharge_cents: 0 },
    { id: id(33), name: 'dick', surcharge_cents: 50 },
  ],
};
const FILLING = {
  id: id(34),
  name: 'Füllung (erfunden)',
  choices: [{ id: id(35), name: 'Spinat', surcharge_cents: 0 }],
};
const CALZONE = {
  ...TONNO,
  id: id(3),
  name: 'Calzone (erfunden)',
  available: true,
  choice_groups: [DOUGH, FILLING],
};
// Kennungen je Gruppe verschieden, damit nur die Zahl der Gruppen und Wahlen geprueft wird.
const choiceNamed = (group: number, n: number) => ({
  id: id(1000 + group * 100 + n),
  name: `Wahl ${n} (erfunden)`,
  surcharge_cents: 0,
});
const groupNamed = (n: number) => ({
  id: id(900 + n),
  name: `Gruppe ${n} (erfunden)`,
  choices: [choiceNamed(n, 1)],
});

const AREA = {
  name: 'Testviertel-Nord (erfunden)',
  postal_code: '99901',
  delivery_fee_cents: 250,
  min_order_cents: 1500,
};
const FREE_AREA = {
  name: 'Testviertel-Mitte (erfunden)',
  postal_code: '99902',
  delivery_fee_cents: 0,
  min_order_cents: 0,
};
const OPEN = { open: true, open_until: '22:00' };
const CLOSED = { open: false, reopens_at: '2026-10-07T09:00:00.000Z' };
const AROUND = { delivery_areas: [AREA, FREE_AREA], opening: OPEN, timezone: 'Europe/Berlin' };

const MENU = {
  categories: [{ name: 'Pizza (erfunden)', items: [PIZZA, TONNO] }],
  ...AROUND,
};

function withItem(item: unknown) {
  return { categories: [{ name: 'Pizza (erfunden)', items: [item] }], ...AROUND };
}

function withAreas(areas: unknown) {
  return { ...MENU, delivery_areas: areas };
}

function withOpening(opening: unknown) {
  return { ...MENU, opening };
}

function without(value: object, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([k]) => k !== key));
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

  it('accepts a menu without categories, without delivery areas and closed without a next opening', () => {
    const empty = {
      categories: [],
      delivery_areas: [],
      opening: { open: false, reopens_at: null },
      timezone: 'Europe/Berlin',
    };
    const parsed = PublicMenuSchema.safeParse(empty);
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual(empty);
  });

  it('accepts an item without description, number or allergens that is switched off', () => {
    expect(PublicMenuSchema.safeParse(withItem(TONNO)).success).toBe(true);
  });

  it('keeps the ids an order needs: item, size, extra, group and choice', () => {
    const parsed = PublicMenuSchema.parse(withItem({ ...CALZONE, options: [] }));
    const item = parsed.categories[0]?.items[0];
    expect(item?.id).toBe(CALZONE.id);
    expect(item?.variants.map((v) => v.id)).toEqual([id(13)]);
    expect(item?.choice_groups.map((g) => g.id)).toEqual([DOUGH.id, FILLING.id]);
    expect(item?.choice_groups.flatMap((g) => g.choices.map((c) => c.id))).toEqual([
      id(32),
      id(33),
      id(35),
    ]);
    expect(PublicMenuSchema.parse(withItem(PIZZA)).categories[0]?.items[0]?.options[0]?.id).toBe(
      CHEESE.id,
    );
  });

  it.each([
    ['the categories', without(MENU, 'categories')],
    ['the delivery areas', without(MENU, 'delivery_areas')],
    ['the opening state', without(MENU, 'opening')],
    ['the time zone', without(MENU, 'timezone')],
  ])('rejects a menu without %s', (_name, changed) => {
    expectRejectedAgainstValid(MENU, changed);
  });

  it('rejects the bare menu form without delivery areas, opening state and time zone', () => {
    expectRejectedAgainstValid(MENU, { categories: [] });
  });

  it.each([
    ['an item', PIZZA, without(PIZZA, 'id')],
    ['a size', PIZZA, { ...PIZZA, variants: [without(SMALL, 'id'), LARGE], options: [] }],
    ['an extra', PIZZA, { ...PIZZA, options: [without(CHEESE, 'id')] }],
    ['a group', CALZONE, { ...CALZONE, choice_groups: [without(DOUGH, 'id'), FILLING] }],
    [
      'a choice',
      CALZONE,
      {
        ...CALZONE,
        choice_groups: [{ ...DOUGH, choices: [{ name: 'dünn', surcharge_cents: 0 }] }, FILLING],
      },
    ],
  ])('rejects %s without its id', (_name, valid, changed) => {
    expectRejectedAgainstValid(withItem(valid), withItem(changed));
  });

  it.each([
    ['an item', withItem({ ...PIZZA, id: 'pizza-23' })],
    ['an extra', withItem({ ...PIZZA, options: [{ ...CHEESE, id: 'kaese' }] })],
    ['a group', withItem({ ...CALZONE, choice_groups: [{ ...DOUGH, id: '' }, FILLING] })],
    [
      'a choice',
      withItem({
        ...CALZONE,
        choice_groups: [
          { ...DOUGH, choices: [{ id: 42, name: 'dünn', surcharge_cents: 0 }] },
          FILLING,
        ],
      }),
    ],
  ])('rejects %s whose id is not a stored id', (_name, changed) => {
    expectRejectedAgainstValid(withItem(CALZONE), changed);
  });

  // Wie auf der Karte der Annahme: dasselbe Extra steht in einem Gericht hoechstens einmal.
  it('rejects the same extra id twice in one item', () => {
    expectRejectedAgainstValid(
      withItem({ ...PIZZA, options: [CHEESE, ONION] }),
      withItem({ ...PIZZA, options: [CHEESE, { ...ONION, id: CHEESE.id }] }),
    );
  });

  it.each([
    ['the tenant id on the menu', { ...MENU, tenant_id: id(1) }],
    ['the list of badly maintained items', { ...MENU, incomplete: [] }],
    [
      'an id on a category',
      { ...MENU, categories: [{ id: id(100), name: 'Pizza (erfunden)', items: [PIZZA] }] },
    ],
    [
      'a sort field on a category',
      { ...MENU, categories: [{ name: 'Pizza (erfunden)', sort_order: 0, items: [PIZZA] }] },
    ],
    ['the tax rate on an item', withItem({ ...PIZZA, tax_rate: 'standard' })],
    ['the archive mark on an item', withItem({ ...PIZZA, archived_at: null })],
    ['the tenant id on an item', withItem({ ...PIZZA, tenant_id: id(1) })],
    ['the category id on an item', withItem({ ...PIZZA, category_id: id(100) })],
    [
      'the archive mark on an extra',
      withItem({ ...PIZZA, options: [{ ...CHEESE, archived_at: null }] }),
    ],
    [
      'the tenant id on an extra',
      withItem({ ...PIZZA, options: [{ ...CHEESE, tenant_id: id(1) }] }),
    ],
    [
      'a sort field on a size',
      withItem({ ...PIZZA, variants: [{ ...SMALL, sort_order: 0 }, LARGE] }),
    ],
    ['the removable ingredients of an item', withItem({ ...PIZZA, ingredients: [] })],
    ['additives, which the menu does not record (Q88)', withItem({ ...PIZZA, additives: [] })],
    ['the zone id on a delivery area', withAreas([{ ...AREA, zone_id: id(41) }])],
    ['an id on a delivery area', withAreas([{ ...AREA, id: id(41) }])],
    ['the tenant id on a delivery area', withAreas([{ ...AREA, tenant_id: id(1) }])],
    ['the archive mark on a delivery area', withAreas([{ ...AREA, archived_at: null }])],
    ['the delivery time of a zone', withAreas([{ ...AREA, delivery_time_minutes: 30 }])],
    ['the tenant id beside the opening state', withOpening({ ...OPEN, tenant_id: id(1) })],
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
    ['a category without items', { ...MENU, categories: [{ name: 'Leer (erfunden)', items: [] }] }],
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
    const groups = Array.from({ length: 5 }, (_, g) => ({
      ...groupNamed(g),
      choices: Array.from({ length: 20 }, (_, n) => choiceNamed(g, n)),
    }));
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
      {
        ...CALZONE,
        choice_groups: [{ ...DOUGH, choices: [{ id: id(32), name: '', surcharge_cents: 0 }] }],
      },
    ],
    [
      'a negative choice surcharge',
      {
        ...CALZONE,
        choice_groups: [{ ...DOUGH, choices: [{ id: id(33), name: 'dick', surcharge_cents: -1 }] }],
      },
    ],
    [
      'a fractional choice surcharge',
      {
        ...CALZONE,
        choice_groups: [
          { ...DOUGH, choices: [{ id: id(33), name: 'dick', surcharge_cents: 0.5 }] },
        ],
      },
    ],
    ['a sort field on a group', { ...CALZONE, choice_groups: [{ ...DOUGH, sort_order: 0 }] }],
    [
      'the archive mark on a choice',
      {
        ...CALZONE,
        choice_groups: [
          {
            ...DOUGH,
            choices: [{ id: id(33), name: 'dick', surcharge_cents: 50, archived_at: null }],
          },
        ],
      },
    ],
    [
      'more groups than the order desk allows',
      { ...CALZONE, choice_groups: Array.from({ length: 6 }, (_, n) => groupNamed(n)) },
    ],
    [
      'more choices in a group than the order desk allows',
      {
        ...CALZONE,
        choice_groups: [
          { ...DOUGH, choices: Array.from({ length: 21 }, (_, n) => choiceNamed(0, n)) },
        ],
      },
    ],
    // Die Datenbank fuehrt jeden Namen je Gericht bzw. Gruppe nur einmal, ohne Gross/klein (Migration 0032).
    [
      'the same group name twice in one item',
      { ...CALZONE, choice_groups: [DOUGH, { ...FILLING, name: 'TEIG (erfunden)' }] },
    ],
    [
      'the same choice name twice in one group',
      {
        ...CALZONE,
        choice_groups: [
          {
            ...DOUGH,
            choices: [
              { id: id(33), name: 'dick', surcharge_cents: 50 },
              { id: id(36), name: 'Dick', surcharge_cents: 60 },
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

describe('PublicMenuSchema: delivery areas', () => {
  it('carries name, postal code, delivery fee and minimum order of each area, in the given order', () => {
    const parsed = PublicMenuSchema.parse(withAreas([FREE_AREA, AREA]));
    expect(parsed.delivery_areas).toEqual([FREE_AREA, AREA]);
  });

  it('offers the form of one area on its own under the site entry', () => {
    expect(PublicDeliveryAreaSchema.parse(AREA)).toEqual(AREA);
    expect(PublicDeliveryAreaSchema.safeParse({ ...AREA, zone_id: id(41) }).success).toBe(false);
  });

  it.each([
    ['negative cents', -1],
    ['fractional cents', 2.5],
    ['euros as text', '2,50'],
    ['no value, as in an incomplete zone', null],
    ['a missing value', undefined],
  ])('rejects a delivery fee given as %s', (_name, fee) => {
    expectRejectedAgainstValid(MENU, withAreas([{ ...AREA, delivery_fee_cents: fee }]));
  });

  it.each([
    ['negative cents', -1],
    ['fractional cents', 1500.5],
    ['euros as text', '15,00'],
    ['no value, as in an incomplete zone', null],
    ['a missing value', undefined],
  ])('rejects a minimum order given as %s', (_name, minimum) => {
    expectRejectedAgainstValid(MENU, withAreas([{ ...AREA, min_order_cents: minimum }]));
  });

  it.each([
    ['an empty name', { ...AREA, name: '' }],
    ['a missing name', without(AREA, 'name')],
    ['an empty postal code', { ...AREA, postal_code: '' }],
    ['no postal code, as in a zone from before ADR 0053', { ...AREA, postal_code: null }],
    ['a missing postal code', without(AREA, 'postal_code')],
  ])('rejects an area with %s', (_name, area) => {
    expectRejectedAgainstValid(MENU, withAreas([area]));
  });
});

// Eine Kennung und ein Gebietsname meinen genau einen Eintrag, sonst waere eine Bestellung mehrdeutig.
describe('PublicMenuSchema: nothing listed twice across the menu', () => {
  it('rejects the same item id in two categories', () => {
    const twice = {
      ...MENU,
      categories: [...MENU.categories, { name: 'Noch einmal (erfunden)', items: [PIZZA] }],
    };
    expectRejectedAgainstValid(MENU, twice);
  });

  it.each([
    ['as stored', AREA.name],
    ['in another case and with blanks around', `  ${AREA.name.toUpperCase()} `],
  ])('rejects a second delivery area with the same name %s', (_name, name) => {
    expectRejectedAgainstValid(MENU, withAreas([AREA, { ...FREE_AREA, name }]));
  });
});

describe('PublicMenuSchema: opening state and time zone', () => {
  it.each([
    ['open until a time of the restaurant', OPEN],
    ['closed until the next opening', CLOSED],
    ['closed without a known next opening', { open: false, reopens_at: null }],
  ])('accepts %s', (_name, opening) => {
    const parsed = PublicMenuSchema.safeParse(withOpening(opening));
    expect(parsed.success).toBe(true);
    expect(parsed.data?.opening).toEqual(opening);
  });

  it.each([
    ['open without an end', { open: true }],
    ['open with an end that is no time of day', { open: true, open_until: '22 Uhr' }],
    [
      'open with a next opening',
      { open: true, open_until: '22:00', reopens_at: CLOSED.reopens_at },
    ],
    ['closed without the next opening', { open: false }],
    ['closed with a next opening that is no instant', { open: false, reopens_at: 'morgen 11 Uhr' }],
    ['closed with an end', { open: false, reopens_at: null, open_until: '22:00' }],
    ['no opening state', null],
    ['a bare flag', true],
  ])('rejects %s', (_name, opening) => {
    expectRejectedAgainstValid(MENU, withOpening(opening));
  });

  it.each([
    ['an empty time zone', ''],
    ['a time zone that does not exist', 'Mars/Testkrater'],
    ['an offset instead of a zone', '+01:00'],
    ['no time zone', null],
  ])('rejects %s', (_name, timezone) => {
    expectRejectedAgainstValid(MENU, { ...MENU, timezone });
  });

  it('accepts the time zone of a restaurant outside Germany', () => {
    expect(PublicMenuSchema.safeParse({ ...MENU, timezone: 'Europe/Vienna' }).success).toBe(true);
  });
});
