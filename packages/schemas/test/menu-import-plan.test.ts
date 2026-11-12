import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  MAX_IMPORT_CATEGORIES,
  MAX_IMPORT_EXTRAS_PER_ITEM,
  MAX_IMPORT_INGREDIENTS_PER_ITEM,
  MAX_IMPORT_ITEMS,
  MenuImportedPayloadSchema,
  menuImportSourceSha256,
  MenuImportPlanSchema,
  type MenuImportPlan,
  type PlannedCategory,
  type PlannedItem,
} from '@fluvo/schemas';

// Der Plan eines Speisekarten-Imports lässt keine Form zu, die die Kern-Befehle nicht schreiben könnten: Preise
// genau in vorhandenen Größen oder genau ein Einheitspreis, Aufpreise genau für die Preise des Gerichts, Namen je
// Gericht und Gruppe eindeutig, Steuer- und Formatzeichen in keinem Namen, feste Obergrenzen. Erfundene Namen.

const src = (row: number) => ({ sheet: 'gerichte.csv' as const, row });

function item(overrides: Partial<PlannedItem> = {}): PlannedItem {
  return {
    source: src(2),
    name: 'Testpizza',
    item_number: '1',
    tax_rate: 'reduced',
    allergens: ['gluten'],
    variants: [
      { size_index: 0, price_cents: 700 },
      { size_index: 1, price_cents: 900 },
    ],
    ingredients: [{ name: 'Testkäse', credit_cents: 50 }],
    extras: [
      {
        source: { sheet: 'extras.csv', row: 2 },
        name: 'Oliven',
        surcharges: [
          { size_index: 0, surcharge_cents: 80 },
          { size_index: 1, surcharge_cents: 120 },
        ],
      },
    ],
    choice_groups: [
      {
        source: { sheet: 'pflichtauswahl.csv', row: 2 },
        name: 'Rand',
        choices: [
          { source: { sheet: 'pflichtauswahl.csv', row: 2 }, name: 'Dünn', surcharge_cents: 0 },
          { source: { sheet: 'pflichtauswahl.csv', row: 3 }, name: 'Dick', surcharge_cents: 50 },
        ],
      },
    ],
    ...overrides,
  };
}

function category(overrides: Partial<PlannedCategory> = {}): PlannedCategory {
  return {
    source: { sheet: 'kategorien.csv', row: 2 },
    name: 'Pizza',
    sizes: ['Klein', 'Groß'],
    items: [item()],
    ...overrides,
  };
}

const plan = (...categories: PlannedCategory[]): MenuImportPlan => ({ categories });
const valid = (p: MenuImportPlan) => MenuImportPlanSchema.safeParse(p).success;
const withItem = (overrides: Partial<PlannedItem>) => plan(category({ items: [item(overrides)] }));

describe('MenuImportPlanSchema', () => {
  it('accepts a well-formed plan', () => {
    expect(valid(plan(category()))).toBe(true);
    const single = item({
      variants: [{ size_index: null, price_cents: 500 }],
      extras: [
        {
          source: { sheet: 'extras.csv', row: 2 },
          name: 'Oliven',
          surcharges: [{ size_index: null, surcharge_cents: 80 }],
        },
      ],
    });
    expect(valid(plan(category({ sizes: [], items: [single] })))).toBe(true);
  });

  it('needs a category and an item', () => {
    expect(valid(plan())).toBe(false);
    expect(valid(plan(category({ items: [] })))).toBe(false);
  });

  it('allows prices only in existing sizes, each once, or exactly one single price', () => {
    expect(valid(withItem({ variants: [{ size_index: 2, price_cents: 1 }], extras: [] }))).toBe(
      false,
    );
    expect(
      valid(
        withItem({
          variants: [
            { size_index: 0, price_cents: 1 },
            { size_index: 0, price_cents: 2 },
          ],
          extras: [],
        }),
      ),
    ).toBe(false);
    expect(valid(withItem({ variants: [{ size_index: null, price_cents: 1 }], extras: [] }))).toBe(
      false,
    );
    expect(
      valid(
        plan(
          category({
            sizes: [],
            items: [item({ variants: [{ size_index: 0, price_cents: 1 }], extras: [] })],
          }),
        ),
      ),
    ).toBe(false);
  });

  it('wants a surcharge for exactly the prices of the item', () => {
    const extra = (surcharges: { size_index: number | null; surcharge_cents: number }[]) =>
      withItem({
        extras: [{ source: { sheet: 'extras.csv', row: 2 }, name: 'Oliven', surcharges }],
      });
    expect(valid(extra([{ size_index: 0, surcharge_cents: 80 }]))).toBe(false);
    expect(
      valid(
        extra([
          { size_index: 0, surcharge_cents: 80 },
          { size_index: 0, surcharge_cents: 90 },
        ]),
      ),
    ).toBe(false);
  });

  it('wants names unique per item and group, regardless of case', () => {
    const [choiceA, choiceB] = item().choice_groups[0]?.choices ?? [];
    if (choiceA === undefined || choiceB === undefined) throw new Error('Testaufbau');
    const group = item().choice_groups[0];
    if (group === undefined) throw new Error('Testaufbau');
    expect(
      valid(
        withItem({
          choice_groups: [{ ...group, choices: [choiceA, { ...choiceB, name: 'dünn' }] }],
        }),
      ),
    ).toBe(false);
    expect(valid(withItem({ choice_groups: [group, { ...group, name: 'rand' }] }))).toBe(false);
    expect(
      valid(
        withItem({
          ingredients: [
            { name: 'Testkäse', credit_cents: 0 },
            { name: 'TESTKÄSE', credit_cents: 0 },
          ],
        }),
      ),
    ).toBe(false);
    const extra = item().extras[0];
    if (extra === undefined) throw new Error('Testaufbau');
    expect(valid(withItem({ extras: [extra, { ...extra, name: 'oliven' }] }))).toBe(false);
  });

  it.each(['\u001b', '\n', '‮', '​'])('rejects %j inside any name', (ch) => {
    const odd = `Test${ch}name`;
    const group = item().choice_groups[0];
    const extra = item().extras[0];
    const choice = group?.choices[0];
    if (group === undefined || extra === undefined || choice === undefined)
      throw new Error('Testaufbau');
    const cases: MenuImportPlan[] = [
      withItem({ name: odd }),
      withItem({ item_number: `1${ch}2` }),
      withItem({ ingredients: [{ name: odd, credit_cents: 0 }] }),
      withItem({ extras: [{ ...extra, name: odd }] }),
      withItem({ choice_groups: [{ ...group, name: odd }] }),
      withItem({ choice_groups: [{ ...group, choices: [{ ...choice, name: odd }] }] }),
      plan(category({ name: odd })),
      plan(category({ sizes: ['Klein', odd] })),
    ];
    expect(cases.map(valid)).toEqual(cases.map(() => false));
  });

  it('caps extras and ingredients per item, items and categories per plan', () => {
    const extra = item().extras[0];
    if (extra === undefined) throw new Error('Testaufbau');
    const extras = Array.from({ length: MAX_IMPORT_EXTRAS_PER_ITEM + 1 }, (_, i) => ({
      ...extra,
      name: `Extra ${i}`,
    }));
    expect(valid(withItem({ extras }))).toBe(false);
    const ingredients = Array.from({ length: MAX_IMPORT_INGREDIENTS_PER_ITEM + 1 }, (_, i) => ({
      name: `Zutat ${i}`,
      credit_cents: 0,
    }));
    expect(valid(withItem({ ingredients }))).toBe(false);
    const items = Array.from({ length: MAX_IMPORT_ITEMS + 1 }, (_, i) =>
      item({ item_number: null, name: `Pizza ${i}` }),
    );
    expect(valid(plan(category({ items })))).toBe(false);
    const categories = Array.from({ length: MAX_IMPORT_CATEGORIES + 1 }, (_, i) =>
      category({ name: `Kategorie ${i}`, items: [item({ item_number: null })] }),
    );
    expect(valid(plan(...categories))).toBe(false);
  });
});

describe('MenuImportedPayloadSchema', () => {
  const counts = {
    categories: 1,
    sizes: 2,
    items: 1,
    ingredients: 1,
    extras: 1,
    choice_groups: 1,
    choices: 2,
  };

  it('carries an optional hash of the source files, never anything else', () => {
    expect(MenuImportedPayloadSchema.safeParse(counts).success).toBe(true);
    expect(
      MenuImportedPayloadSchema.safeParse({ ...counts, source_sha256: 'a'.repeat(64) }).success,
    ).toBe(true);
    expect(
      MenuImportedPayloadSchema.safeParse({ ...counts, source_sha256: 'A'.repeat(64) }).success,
    ).toBe(false);
    expect(
      MenuImportedPayloadSchema.safeParse({ ...counts, source_sha256: 'kategorien.csv' }).success,
    ).toBe(false);
  });
});

describe('MenuImportPlanSchema: Rand, Schreibweise, Eindeutigkeit', () => {
  it.each(['Salat\n', '\nSalat', '\tSalat'])('rejects %j instead of trimming it away', (odd) => {
    const extra = item().extras[0];
    if (extra === undefined) throw new Error('Testaufbau');
    const cases: MenuImportPlan[] = [
      withItem({ name: odd }),
      withItem({ ingredients: [{ name: odd, credit_cents: 0 }] }),
      withItem({ extras: [{ ...extra, name: odd }] }),
    ];
    expect(cases.map(valid)).toEqual([false, false, false]);
    expect(valid(withItem({ item_number: '12\n' }))).toBe(false);
  });

  it('writes names in composed form and compares them so', () => {
    const decomposed = 'Käse';
    const parsed = MenuImportPlanSchema.parse(
      withItem({ name: decomposed, ingredients: [{ name: decomposed, credit_cents: 0 }] }),
    );
    const planned = parsed.categories[0]?.items[0];
    expect([planned?.name, planned?.ingredients[0]?.name]).toEqual(['Käse', 'Käse']);
    expect(
      valid(
        withItem({
          ingredients: [
            { name: 'Käse', credit_cents: 0 },
            { name: decomposed, credit_cents: 0 },
          ],
        }),
      ),
    ).toBe(false);
  });

  it('wants category names and item numbers unique across the plan', () => {
    const other = (overrides: Partial<PlannedCategory>) =>
      category({ items: [item({ item_number: '2' })], ...overrides });
    expect(valid(plan(category(), other({ name: ' pizza ' })))).toBe(false);
    expect(
      valid(plan(category(), other({ name: 'Pasta', items: [item({ item_number: '1' })] }))),
    ).toBe(false);
    expect(
      valid(
        plan(
          category({ items: [item({ item_number: 'A1' })] }),
          other({ name: 'Pasta', items: [item({ item_number: 'a1' })] }),
        ),
      ),
    ).toBe(false);
    expect(valid(plan(category(), other({ name: 'Pasta' })))).toBe(true);
  });
});

describe('menuImportSourceSha256', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);

  // Dieselbe Bildung unabhängig nachgerechnet: je Datei in fester Reihenfolge 8 Byte Länge (big endian), dann die Bytes.
  function expected(parts: readonly (string | undefined)[]): string {
    const hash = createHash('sha256');
    for (const part of parts) {
      const data = part === undefined ? new Uint8Array() : bytes(part);
      const length = Buffer.alloc(8);
      length.writeBigUInt64BE(BigInt(data.byteLength));
      hash.update(length);
      hash.update(data);
    }
    return hash.digest('hex');
  }

  it('hashes the four files in fixed order with their lengths', async () => {
    const files = {
      'pflichtauswahl.csv': bytes('d'),
      'kategorien.csv': bytes('a'),
      'gerichte.csv': bytes('bb'),
    };
    expect(await menuImportSourceSha256(files)).toBe(expected(['a', 'bb', undefined, 'd']));
  });

  it('tells apart where a byte belongs', async () => {
    const one = await menuImportSourceSha256({
      'kategorien.csv': bytes('ab'),
      'gerichte.csv': bytes('c'),
    });
    const two = await menuImportSourceSha256({
      'kategorien.csv': bytes('a'),
      'gerichte.csv': bytes('bc'),
    });
    expect(one).not.toBe(two);
    expect(MenuImportedPayloadSchema.shape.source_sha256.safeParse(one).success).toBe(true);
  });
});
