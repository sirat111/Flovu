import { readOrderingMenu, readPublicMenu } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedCategory,
  seedChoice,
  seedChoiceGroup,
  seedItem,
  seedMenu,
  seedOption,
  seedOptionVariantPrice,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import { PublicMenuSchema, type PublicMenu } from '@fluvo/schemas/site';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Die oeffentliche Karte fuer die Website gegen echtes PostgreSQL, gelesen als `fluvo_app` unter `withTenant`
// (ADR 0078 Punkt 5 und 6): dieselben Gerichte, Groessen und Preise wie die Karte der Annahme, dazu Beschreibung
// und Allergene. Archiviertes fehlt, „momentan aus" bleibt erkennbar (FA-12). Fehlpflege nimmt nur den einen
// Artikel weg. Die Karte traegt die Kennungen, die eine Bestellung braucht (ADR 0081 Punkt 4), sonst keine internen
// Felder und nichts von einer fremden Karte. Liefergebiete und Oeffnungszustand pruefen eigene Dateien; die
// Restaurants hier haben keine Zonen und keine Oeffnungszeiten. Erfundene, erkennbar unechte Testdaten.

const ARCHIVED = '2026-10-01T00:00:00.000Z';
const NOW = TUESDAY_NOON_BERLIN;
// Ohne Zonen und ohne Oeffnungszeiten: kein Liefergebiet, geschlossen ohne bekannte naechste Oeffnung.
const NOTHING_AROUND = {
  delivery_areas: [],
  opening: { open: false, reopens_at: null },
  timezone: 'Europe/Berlin',
} as const;

type Seeded = {
  readonly tenantId: string;
  readonly categories: { readonly pizza: string; readonly drinks: string; readonly empty: string };
  readonly salami: { readonly id: string; readonly standard: string };
  readonly margherita: {
    readonly id: string;
    readonly small: string;
    readonly large: string;
    readonly party: string;
    readonly family: string;
    readonly onion: string;
    readonly cheese: string;
    readonly olives: string;
  };
  readonly tonno: { readonly id: string; readonly standard: string };
  readonly cola: { readonly id: string; readonly standard: string };
  readonly archivedItem: string;
  readonly noSize: string;
};

async function setDescription(
  migrator: DbClient,
  tenantId: string,
  itemId: string,
  description: string | null,
): Promise<void> {
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(`update menu_items set description = $1 where id = $2`, [
      description,
      itemId,
    ]);
  });
}

// Entfernt die Groesse der Kategorie, an der ein Preis haengt (ADR 0054), nicht den Preis selbst.
async function archiveCategorySizeOf(
  migrator: DbClient,
  tenantId: string,
  variantId: string,
): Promise<void> {
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `update menu_category_sizes set archived_at = $1
        where id = (select size_id from menu_item_variants where id = $2)`,
      [ARCHIVED, variantId],
    );
  });
}

async function seedPizzeria(migrator: DbClient): Promise<Seeded> {
  const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Schaufenster (erfunden)' });
  const t = tenant.id;
  const menuId = await seedMenu(migrator, t);
  // Angelegt in anderer Reihenfolge, als die Karte sie zeigt.
  const drinks = await seedCategory(migrator, t, menuId, {
    name: 'Getränke (erfunden)',
    sortOrder: 1,
  });
  const pizza = await seedCategory(migrator, t, menuId, { name: 'Pizza (erfunden)', sortOrder: 0 });
  const empty = await seedCategory(migrator, t, menuId, { name: 'Leer (erfunden)', sortOrder: 2 });

  const margherita = await seedItem(migrator, t, pizza, {
    name: 'Pizza Margherita (erfunden)',
    itemNumber: '23',
    allergens: ['gluten', 'milk'],
    sortOrder: 1,
  });
  const large = await seedVariant(migrator, t, margherita, {
    name: 'groß',
    priceCents: 1050,
    sortOrder: 1,
  });
  const small = await seedVariant(migrator, t, margherita, {
    name: 'klein',
    priceCents: 750,
    sortOrder: 0,
  });
  const party = await seedVariant(migrator, t, margherita, {
    name: 'Party',
    priceCents: 1890,
    sortOrder: 2,
    archivedAt: ARCHIVED,
  });
  const family = await seedVariant(migrator, t, margherita, {
    name: 'Familie',
    priceCents: 2190,
    sortOrder: 3,
  });
  await archiveCategorySizeOf(migrator, t, family);
  const cheese = await seedOption(migrator, t, margherita, {
    name: 'Extra Käse (erfunden)',
    sortOrder: 1,
  });
  const onion = await seedOption(migrator, t, margherita, {
    name: 'Zwiebeln (erfunden)',
    sortOrder: 0,
  });
  const olives = await seedOption(migrator, t, margherita, {
    name: 'Oliven (erfunden)',
    sortOrder: 2,
    archivedAt: ARCHIVED,
  });
  for (const [optionId, variantId, cents] of [
    [cheese, small, 100],
    [cheese, large, 150],
    [cheese, party, 250],
    [cheese, family, 300],
    // Zwiebeln nur fuer „klein" gepflegt.
    [onion, small, 80],
    [olives, small, 90],
    [olives, large, 90],
  ] as const) {
    await seedOptionVariantPrice(migrator, t, {
      itemId: margherita,
      optionId,
      variantId,
      surchargeCents: cents,
    });
  }

  const salami = await seedItem(migrator, t, pizza, {
    name: 'Pizza Salami (erfunden)',
    itemNumber: '7',
    allergens: ['gluten', 'milk', 'mustard'],
    sortOrder: 0,
  });
  await setDescription(migrator, t, salami, 'Mit Salami vom Testhof (erfunden)');
  const salamiStandard = await seedVariant(migrator, t, salami, {
    name: 'Standard',
    priceCents: 900,
  });

  const tonno = await seedItem(migrator, t, pizza, {
    name: 'Pizza Tonno (erfunden)',
    allergens: ['fish', 'gluten'],
    available: false,
    sortOrder: 2,
  });
  await setDescription(migrator, t, tonno, 'Mit Thunfisch aus dem Testmeer (erfunden)');
  const tonnoStandard = await seedVariant(migrator, t, tonno, {
    name: 'Standard',
    priceCents: 1100,
  });

  const noSize = await seedItem(migrator, t, pizza, {
    name: 'Pizza ohne Größe (erfunden)',
    allergens: ['gluten'],
    sortOrder: 3,
  });

  const cola = await seedItem(migrator, t, drinks, {
    name: 'Cola (erfunden)',
    itemNumber: '90',
    taxRate: 'reduced',
  });
  // Eine leere Beschreibung ist keine Beschreibung.
  await setDescription(migrator, t, cola, '');
  const colaStandard = await seedVariant(migrator, t, cola, { name: '0,33 l', priceCents: 250 });

  const archivedItem = await seedItem(migrator, t, empty, {
    name: 'Alte Pizza (erfunden)',
    allergens: ['gluten'],
    archivedAt: ARCHIVED,
  });
  await setDescription(migrator, t, archivedItem, 'Gibt es nicht mehr (erfunden)');
  await seedVariant(migrator, t, archivedItem, { name: 'Standard', priceCents: 800 });

  return {
    tenantId: t,
    categories: { pizza, drinks, empty },
    salami: { id: salami, standard: salamiStandard },
    margherita: { id: margherita, small, large, party, family, onion, cheese, olives },
    tonno: { id: tonno, standard: tonnoStandard },
    cola: { id: cola, standard: colaStandard },
    archivedItem,
    noSize,
  };
}

function publicMenuOf(tenantId: string): Promise<PublicMenu> {
  return withTenant(tenantId, (tx) => readPublicMenu(tx, { now: NOW }));
}

function itemsOf(menu: PublicMenu) {
  return menu.categories.flatMap((c) => c.items);
}

describe('readPublicMenu (real PostgreSQL)', () => {
  let migrator: DbClient;
  let a: Seeded;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedPizzeria(migrator);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('shows categories, items, sizes with price and extras priced per size in menu order', async () => {
    expect(await publicMenuOf(a.tenantId)).toEqual({
      categories: [
        {
          name: 'Pizza (erfunden)',
          items: [
            {
              id: a.salami.id,
              name: 'Pizza Salami (erfunden)',
              item_number: '7',
              description: 'Mit Salami vom Testhof (erfunden)',
              allergens: ['gluten', 'milk', 'mustard'],
              available: true,
              variants: [{ id: a.salami.standard, name: 'Standard', price_cents: 900 }],
              options: [],
              choice_groups: [],
            },
            {
              id: a.margherita.id,
              name: 'Pizza Margherita (erfunden)',
              item_number: '23',
              description: null,
              allergens: ['gluten', 'milk'],
              available: true,
              variants: [
                { id: a.margherita.small, name: 'klein', price_cents: 750 },
                { id: a.margherita.large, name: 'groß', price_cents: 1050 },
              ],
              options: [
                {
                  id: a.margherita.onion,
                  name: 'Zwiebeln (erfunden)',
                  surcharges: [{ variant_id: a.margherita.small, surcharge_cents: 80 }],
                },
                {
                  id: a.margherita.cheese,
                  name: 'Extra Käse (erfunden)',
                  surcharges: [
                    { variant_id: a.margherita.small, surcharge_cents: 100 },
                    { variant_id: a.margherita.large, surcharge_cents: 150 },
                  ],
                },
              ],
              choice_groups: [],
            },
            {
              id: a.tonno.id,
              name: 'Pizza Tonno (erfunden)',
              item_number: null,
              description: 'Mit Thunfisch aus dem Testmeer (erfunden)',
              allergens: ['fish', 'gluten'],
              available: false,
              variants: [{ id: a.tonno.standard, name: 'Standard', price_cents: 1100 }],
              options: [],
              choice_groups: [],
            },
          ],
        },
        {
          name: 'Getränke (erfunden)',
          items: [
            {
              id: a.cola.id,
              name: 'Cola (erfunden)',
              item_number: '90',
              description: null,
              allergens: [],
              available: true,
              variants: [{ id: a.cola.standard, name: '0,33 l', price_cents: 250 }],
              options: [],
              choice_groups: [],
            },
          ],
        },
      ],
      ...NOTHING_AROUND,
    });
  });

  it('carries allergens and description of each item; an item without description still shows', async () => {
    const items = itemsOf(await publicMenuOf(a.tenantId));
    const byName = new Map(items.map((i) => [i.name, i]));
    expect(byName.get('Pizza Salami (erfunden)')?.allergens).toEqual(['gluten', 'milk', 'mustard']);
    expect(byName.get('Pizza Salami (erfunden)')?.description).toBe(
      'Mit Salami vom Testhof (erfunden)',
    );
    expect(byName.get('Pizza Tonno (erfunden)')?.allergens).toEqual(['fish', 'gluten']);
    // Ohne Beschreibung (gar keine oder eine leere) bleibt der Artikel auf der Karte.
    expect(byName.get('Pizza Margherita (erfunden)')?.description).toBeNull();
    expect(byName.get('Cola (erfunden)')?.description).toBeNull();
    expect(items.map((i) => i.name)).toEqual([
      'Pizza Salami (erfunden)',
      'Pizza Margherita (erfunden)',
      'Pizza Tonno (erfunden)',
      'Cola (erfunden)',
    ]);
  });

  it('leaves out archived items, sizes and extras and keeps a switched-off item marked as such (FA-12)', async () => {
    const menu = await publicMenuOf(a.tenantId);
    const text = JSON.stringify(menu);
    for (const hidden of [
      'Alte Pizza (erfunden)',
      'Gibt es nicht mehr (erfunden)',
      'Leer (erfunden)',
      'Oliven (erfunden)',
      'Party',
      'Familie',
      a.margherita.party,
      a.margherita.family,
    ]) {
      expect(text).not.toContain(hidden);
    }
    const tonno = itemsOf(menu).find((i) => i.name === 'Pizza Tonno (erfunden)');
    expect(tonno?.available).toBe(false);
    expect(tonno?.variants).toEqual([
      { id: a.tonno.standard, name: 'Standard', price_cents: 1100 },
    ]);
  });

  // ADR 0081 Punkt 4: nach aussen nur die Kennungen, die eine Bestellung braucht (Gericht, Groesse, Extra, Wahl);
  // die Kategorie, Archiviertes und Fehlgepflegtes bleiben drinnen.
  it('exposes no tenant id, no tax rate and no internal state or ids beyond what an order needs', async () => {
    const menu = await publicMenuOf(a.tenantId);
    const text = JSON.stringify(menu);
    for (const key of [
      'tenant_id',
      'tax_rate',
      'archived_at',
      'sort_order',
      'incomplete',
      'category_id',
      'item_id',
      'option_id',
      'size_id',
      'zone_id',
      'ingredients',
      'reduced',
    ]) {
      expect(text).not.toContain(key);
    }
    for (const internalId of [
      a.tenantId,
      a.categories.pizza,
      a.categories.drinks,
      a.categories.empty,
      a.margherita.olives,
      a.margherita.party,
      a.margherita.family,
      a.archivedItem,
      a.noSize,
    ]) {
      expect(text).not.toContain(internalId);
    }
    for (const category of menu.categories)
      expect(Object.keys(category).sort()).toEqual(['items', 'name']);
    expect(itemsOf(menu).map((i) => i.id)).toEqual([
      a.salami.id,
      a.margherita.id,
      a.tonno.id,
      a.cola.id,
    ]);
    expect(itemsOf(menu).flatMap((i) => i.options.map((o) => o.id))).toEqual([
      a.margherita.onion,
      a.margherita.cheese,
    ]);
  });

  it('passes the public schema unchanged', async () => {
    const menu = await publicMenuOf(a.tenantId);
    const parsed = PublicMenuSchema.safeParse(menu);
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual(menu);
  });

  it('offers the same dishes, sizes, prices and ids as the menu of the order desk', async () => {
    const ordering = await withTenant(a.tenantId, (tx) => readOrderingMenu(tx));
    const published = await publicMenuOf(a.tenantId);
    const shape = (
      categories: readonly {
        name: string;
        items: readonly {
          id: string;
          name: string;
          available: boolean;
          variants: readonly { id: string; name: string; price_cents: number }[];
          options: readonly {
            id: string;
            name: string;
            surcharges: readonly { variant_id: string; surcharge_cents: number }[];
          }[];
          choice_groups: readonly {
            id: string;
            name: string;
            choices: readonly { id: string; name: string; surcharge_cents: number }[];
          }[];
        }[];
      }[],
    ) =>
      categories.map((c) => ({
        name: c.name,
        items: c.items.map((i) => ({
          id: i.id,
          name: i.name,
          available: i.available,
          variants: i.variants,
          options: i.options.map((o) => ({ id: o.id, name: o.name, surcharges: o.surcharges })),
          choice_groups: i.choice_groups.map((g) => ({
            id: g.id,
            name: g.name,
            choices: g.choices.map((ch) => ({
              id: ch.id,
              name: ch.name,
              surcharge_cents: ch.surcharge_cents,
            })),
          })),
        })),
      }));
    expect(shape(published.categories)).toEqual(shape(ordering.categories));
  });

  it('leaves out a badly maintained item on its own and still returns the rest of the menu', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Fehlpflege (erfunden)' });
    const t = tenant.id;
    const menuId = await seedMenu(migrator, t);
    const pizza = await seedCategory(migrator, t, menuId, { name: 'Pizza (erfunden)' });
    const good = await seedItem(migrator, t, pizza, {
      name: 'Pizza Gut (erfunden)',
      allergens: ['gluten'],
    });
    const goodStandard = await seedVariant(migrator, t, good, {
      name: 'Standard',
      priceCents: 900,
    });
    // Ohne Groesse.
    await seedItem(migrator, t, pizza, { name: 'Pizza ohne Preis (erfunden)', sortOrder: 1 });
    // Allergene, die es nach LMIV nicht gibt oder doppelt: lieber nicht zeigen als falsch zeigen.
    const unknownAllergen = await seedItem(migrator, t, pizza, {
      name: 'Pizza Fantasie-Allergen (erfunden)',
      allergens: ['gluten', 'glitter'],
      sortOrder: 2,
    });
    await seedVariant(migrator, t, unknownAllergen, { name: 'Standard', priceCents: 900 });
    const twiceAllergen = await seedItem(migrator, t, pizza, {
      name: 'Pizza Doppel-Allergen (erfunden)',
      allergens: ['milk', 'milk'],
      sortOrder: 3,
    });
    await seedVariant(migrator, t, twiceAllergen, { name: 'Standard', priceCents: 900 });
    // Negativer Preis.
    const negative = await seedItem(migrator, t, pizza, {
      name: 'Pizza Kaputt (erfunden)',
      sortOrder: 4,
    });
    await seedVariant(migrator, t, negative, { name: 'Standard', priceCents: -424242 });
    // Eine Kategorie ohne Namen nimmt nur ihre Artikel weg.
    const unnamedCategory = await seedCategory(migrator, t, menuId, { name: '', sortOrder: 1 });
    const hidden = await seedItem(migrator, t, unnamedCategory, {
      name: 'Pizza Versteckt (erfunden)',
    });
    await seedVariant(migrator, t, hidden, { name: 'Standard', priceCents: 900 });

    const menu = await publicMenuOf(t);
    expect(menu).toEqual({
      categories: [
        {
          name: 'Pizza (erfunden)',
          items: [
            {
              id: good,
              name: 'Pizza Gut (erfunden)',
              item_number: null,
              description: null,
              allergens: ['gluten'],
              available: true,
              variants: [{ id: goodStandard, name: 'Standard', price_cents: 900 }],
              options: [],
              choice_groups: [],
            },
          ],
        },
      ],
      ...NOTHING_AROUND,
    });
    expect(JSON.stringify(menu)).not.toContain('424242');
    expect(JSON.stringify(menu)).not.toContain('glitter');
  });

  it('shows each restaurant only its own menu', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Trattoria Nachbar (erfunden)' });
    const b = tenant.id;
    const menuId = await seedMenu(migrator, b);
    const pasta = await seedCategory(migrator, b, menuId, { name: 'Pasta (erfunden)' });
    const penne = await seedItem(migrator, b, pasta, {
      name: 'Penne Testgarten (erfunden)',
      allergens: ['gluten', 'eggs'],
    });
    await setDescription(migrator, b, penne, 'Nur bei der Trattoria (erfunden)');
    const penneStandard = await seedVariant(migrator, b, penne, {
      name: 'Standard',
      priceCents: 990,
    });

    const ofA = await publicMenuOf(a.tenantId);
    const ofB = await publicMenuOf(b);

    expect(ofB).toEqual({
      categories: [
        {
          name: 'Pasta (erfunden)',
          items: [
            {
              id: penne,
              name: 'Penne Testgarten (erfunden)',
              item_number: null,
              description: 'Nur bei der Trattoria (erfunden)',
              allergens: ['gluten', 'eggs'],
              available: true,
              variants: [{ id: penneStandard, name: 'Standard', price_cents: 990 }],
              options: [],
              choice_groups: [],
            },
          ],
        },
      ],
      ...NOTHING_AROUND,
    });
    const textA = JSON.stringify(ofA);
    for (const ofOther of [
      'Pasta (erfunden)',
      'Penne Testgarten (erfunden)',
      'Nur bei der Trattoria (erfunden)',
      penne,
      penneStandard,
    ]) {
      expect(textA).not.toContain(ofOther);
    }
    const textB = JSON.stringify(ofB);
    for (const ofOther of [
      'Pizza (erfunden)',
      'Pizza Salami (erfunden)',
      'Mit Salami vom Testhof (erfunden)',
      a.salami.id,
      a.margherita.id,
      a.margherita.cheese,
      a.salami.standard,
      a.margherita.small,
      a.margherita.large,
      a.cola.standard,
    ]) {
      expect(textB).not.toContain(ofOther);
    }
  });

  it('gives a restaurant without a menu an empty menu', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Imbiss ohne Karte (erfunden)' });
    expect(await publicMenuOf(tenant.id)).toEqual({ categories: [], ...NOTHING_AROUND });
  });

  it('treats a description of nothing but whitespace as none and keeps any other text as stored', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Leerraum (erfunden)' });
    const t = tenant.id;
    const menuId = await seedMenu(migrator, t);
    const pizza = await seedCategory(migrator, t, menuId, { name: 'Pizza (erfunden)' });
    const blank = await seedItem(migrator, t, pizza, { name: 'Pizza Leer (erfunden)' });
    await setDescription(migrator, t, blank, ' \n\t ');
    await seedVariant(migrator, t, blank, { name: 'Standard', priceCents: 900 });
    const padded = await seedItem(migrator, t, pizza, {
      name: 'Pizza Basilikum (erfunden)',
      sortOrder: 1,
    });
    await setDescription(migrator, t, padded, '  Mit Basilikum aus dem Testbeet (erfunden)  ');
    await seedVariant(migrator, t, padded, { name: 'Standard', priceCents: 950 });

    const items = itemsOf(await publicMenuOf(t));
    expect(items.map((i) => [i.name, i.description])).toEqual([
      ['Pizza Leer (erfunden)', null],
      ['Pizza Basilikum (erfunden)', '  Mit Basilikum aus dem Testbeet (erfunden)  '],
    ]);
  });

  it('shows an extra only with the sizes it is priced for and leaves out one priced for none', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Extras (erfunden)' });
    const t = tenant.id;
    const menuId = await seedMenu(migrator, t);
    const pizza = await seedCategory(migrator, t, menuId, { name: 'Pizza (erfunden)' });
    const item = await seedItem(migrator, t, pizza, { name: 'Pizza Extras (erfunden)' });
    const small = await seedVariant(migrator, t, item, {
      name: 'klein',
      priceCents: 750,
      sortOrder: 0,
    });
    const large = await seedVariant(migrator, t, item, {
      name: 'groß',
      priceCents: 1050,
      sortOrder: 1,
    });
    const onion = await seedOption(migrator, t, item, {
      name: 'Zwiebeln (erfunden)',
      sortOrder: 0,
    });
    const olives = await seedOption(migrator, t, item, {
      name: 'Oliven (erfunden)',
      sortOrder: 1,
    });
    const cheese = await seedOption(migrator, t, item, {
      name: 'Extra Käse (erfunden)',
      sortOrder: 2,
    });
    for (const [optionId, variantId, cents] of [
      [onion, small, 80],
      [cheese, small, 100],
      [cheese, large, 150],
    ] as const) {
      await seedOptionVariantPrice(migrator, t, {
        itemId: item,
        optionId,
        variantId,
        surchargeCents: cents,
      });
    }

    const reported: unknown[] = [];
    const menu = await withTenant(t, (tx) =>
      readPublicMenu(tx, { now: NOW, onInvalid: (entry) => reported.push(entry) }),
    );
    expect(itemsOf(menu)[0]?.options).toEqual([
      {
        id: onion,
        name: 'Zwiebeln (erfunden)',
        surcharges: [{ variant_id: small, surcharge_cents: 80 }],
      },
      {
        id: cheese,
        name: 'Extra Käse (erfunden)',
        surcharges: [
          { variant_id: small, surcharge_cents: 100 },
          { variant_id: large, surcharge_cents: 150 },
        ],
      },
    ]);
    expect(JSON.stringify(menu)).not.toContain('Oliven');
    expect(JSON.stringify(menu)).not.toContain(olives);
    expect(reported).toEqual(
      expect.arrayContaining([{ item_id: item, option_id: olives, problem: 'surcharge_missing' }]),
    );
  });

  it('reports each item left off the public menu by id, field path and code, never by value', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Meldungen (erfunden)' });
    const t = tenant.id;
    const menuId = await seedMenu(migrator, t);
    const pizza = await seedCategory(migrator, t, menuId, { name: 'Pizza (erfunden)' });
    const good = await seedItem(migrator, t, pizza, { name: 'Pizza Gut (erfunden)' });
    await seedVariant(migrator, t, good, { name: 'Standard', priceCents: 900 });
    const noSize = await seedItem(migrator, t, pizza, {
      name: 'Pizza ohne Preis (erfunden)',
      sortOrder: 1,
    });
    const unknownAllergen = await seedItem(migrator, t, pizza, {
      name: 'Pizza Fantasie-Allergen (erfunden)',
      allergens: ['gluten', 'glitter'],
      sortOrder: 2,
    });
    await seedVariant(migrator, t, unknownAllergen, { name: 'Standard', priceCents: 900 });
    const twiceAllergen = await seedItem(migrator, t, pizza, {
      name: 'Pizza Doppel-Allergen (erfunden)',
      allergens: ['milk', 'milk'],
      sortOrder: 3,
    });
    await seedVariant(migrator, t, twiceAllergen, { name: 'Standard', priceCents: 900 });

    const reported: { entry: unknown; issues: unknown }[] = [];
    const menu = await withTenant(t, (tx) =>
      readPublicMenu(tx, {
        now: NOW,
        onInvalid: (entry, issues) => reported.push({ entry, issues }),
      }),
    );

    expect(itemsOf(menu).map((i) => i.name)).toEqual(['Pizza Gut (erfunden)']);
    // Ein Kanal fuer alles, was fehlt: die Fehlpflege der Karte und was nur die Website nicht zeigt, je einmal.
    expect(reported).toHaveLength(3);
    expect(reported).toEqual(
      expect.arrayContaining([
        { entry: { item_id: noSize, problem: 'no_size' }, issues: [] },
        {
          entry: { item_id: unknownAllergen, problem: 'invalid_item' },
          issues: [{ path: 'allergens.1', code: 'invalid_value' }],
        },
        {
          entry: { item_id: twiceAllergen, problem: 'invalid_item' },
          issues: [{ path: 'allergens', code: 'custom' }],
        },
      ]),
    );
    const text = JSON.stringify(reported);
    for (const value of ['glitter', 'milk', 'gluten', '(erfunden)']) {
      expect(text).not.toContain(value);
    }
  });

  describe('required choices (ADR 0055)', () => {
    // Je Restaurant eine Calzone mit zwei Gruppen in gepflegter Reihenfolge (angelegt umgekehrt), einer entfernten
    // Wahl und einer entfernten Gruppe; dazu ein Gericht ohne Gruppen und eins, dessen einzige Wahl entfernt ist.
    async function seedCalzoneShop(label: string) {
      const tenant = await seedTenant(migrator, { name: `Test-Calzoneria ${label} (erfunden)` });
      const t = tenant.id;
      const menuId = await seedMenu(migrator, t);
      const category = await seedCategory(migrator, t, menuId, {
        name: `Calzone ${label} (erfunden)`,
      });
      const calzone = await seedItem(migrator, t, category, {
        name: `Calzone ${label} (erfunden)`,
      });
      await seedVariant(migrator, t, calzone, { name: 'Standard', priceCents: 1050 });
      const filling = await seedChoiceGroup(migrator, t, calzone, {
        name: `Füllung ${label} (erfunden)`,
        sortOrder: 1,
      });
      const spinach = await seedChoice(migrator, t, {
        itemId: calzone,
        groupId: filling,
        name: `Spinat ${label}`,
      });
      const dough = await seedChoiceGroup(migrator, t, calzone, {
        name: `Teig ${label} (erfunden)`,
        sortOrder: 0,
      });
      const thick = await seedChoice(migrator, t, {
        itemId: calzone,
        groupId: dough,
        name: `dick ${label}`,
        surchargeCents: 50,
        sortOrder: 1,
      });
      const thin = await seedChoice(migrator, t, {
        itemId: calzone,
        groupId: dough,
        name: `dünn ${label}`,
        sortOrder: 0,
      });
      const wholegrain = await seedChoice(migrator, t, {
        itemId: calzone,
        groupId: dough,
        name: `Vollkorn ${label}`,
        surchargeCents: 70,
        sortOrder: 2,
        archivedAt: ARCHIVED,
      });
      const oldGroup = await seedChoiceGroup(migrator, t, calzone, {
        name: `Soße ${label} (erfunden)`,
        sortOrder: 2,
        archivedAt: ARCHIVED,
      });
      const oldSauce = await seedChoice(migrator, t, {
        itemId: calzone,
        groupId: oldGroup,
        name: `Hollandaise ${label}`,
        surchargeCents: 90,
      });

      const plain = await seedItem(migrator, t, category, {
        name: `Pizza ohne Wahl ${label} (erfunden)`,
        sortOrder: 1,
      });
      await seedVariant(migrator, t, plain, { name: 'Standard', priceCents: 900 });

      const noChoice = await seedItem(migrator, t, category, {
        name: `Calzone leer ${label} (erfunden)`,
        sortOrder: 2,
      });
      await seedVariant(migrator, t, noChoice, { name: 'Standard', priceCents: 1050 });
      const emptyGroup = await seedChoiceGroup(migrator, t, noChoice, {
        name: `Teig leer ${label} (erfunden)`,
      });
      const gone = await seedChoice(migrator, t, {
        itemId: noChoice,
        groupId: emptyGroup,
        name: `dünn leer ${label}`,
        archivedAt: ARCHIVED,
      });

      return {
        tenantId: t,
        calzone,
        plain,
        noChoice,
        filling,
        dough,
        spinach,
        thick,
        thin,
        // Was eine Bestellung waehlen kann: Gerichte, Gruppen und Wahlen auf der Karte.
        shown: [calzone, plain, filling, dough, spinach, thick, thin],
        // Entfernt oder nicht bestellbar: nie nach aussen.
        hidden: [noChoice, oldGroup, emptyGroup, wholegrain, oldSauce, gone],
      };
    }

    it('shows groups and choices in their order with surcharges, as the order desk offers them', async () => {
      const shop = await seedCalzoneShop('A');
      const reported: { entry: unknown; issues: unknown }[] = [];
      const menu = await withTenant(shop.tenantId, (tx) =>
        readPublicMenu(tx, {
          now: NOW,
          onInvalid: (entry, issues) => reported.push({ entry, issues }),
        }),
      );

      expect(itemsOf(menu).map((i) => [i.name, i.choice_groups])).toEqual([
        [
          'Calzone A (erfunden)',
          [
            {
              id: shop.dough,
              name: 'Teig A (erfunden)',
              choices: [
                { id: shop.thin, name: 'dünn A', surcharge_cents: 0 },
                { id: shop.thick, name: 'dick A', surcharge_cents: 50 },
              ],
            },
            {
              id: shop.filling,
              name: 'Füllung A (erfunden)',
              choices: [{ id: shop.spinach, name: 'Spinat A', surcharge_cents: 0 }],
            },
          ],
        ],
        ['Pizza ohne Wahl A (erfunden)', []],
      ]);
      // Entfernte Wahl und entfernte Gruppe fehlen wie bei der Annahme; ein Gericht, dessen Gruppe keine Wahl mehr
      // hat, fehlt und wird genau einmal gemeldet.
      const text = JSON.stringify(menu);
      for (const hidden of [
        'Vollkorn A',
        'Soße A',
        'Hollandaise A',
        'Calzone leer A',
        'Teig leer A',
      ]) {
        expect(text).not.toContain(hidden);
      }
      expect(reported).toEqual([
        { entry: { item_id: shop.noChoice, problem: 'no_choice' }, issues: [] },
      ]);
      expect(PublicMenuSchema.safeParse(menu).success).toBe(true);
    });

    // ADR 0081 Punkt 4: Gerichte, Gruppen und Wahlen tragen ihre Kennung, weil eine Bestellung sie schickt; entfernte
    // und nicht bestellbare nie, und nie die eines anderen Restaurants.
    it('shows the ids of its own orderable items, groups and choices only, never those of another restaurant', async () => {
      const a = await seedCalzoneShop('Nord');
      const b = await seedCalzoneShop('Süd');
      const ofA = JSON.stringify(await publicMenuOf(a.tenantId));
      const ofB = JSON.stringify(await publicMenuOf(b.tenantId));

      expect(ofA).toContain('Teig Nord (erfunden)');
      expect(ofB).toContain('Teig Süd (erfunden)');
      for (const own of a.shown) expect(ofA).toContain(own);
      for (const own of b.shown) expect(ofB).toContain(own);
      for (const fromB of ['Süd', ...b.shown, ...b.hidden]) expect(ofA).not.toContain(fromB);
      for (const fromA of ['Nord', ...a.shown, ...a.hidden]) expect(ofB).not.toContain(fromA);
      for (const gone of a.hidden) expect(ofA).not.toContain(gone);
      for (const gone of b.hidden) expect(ofB).not.toContain(gone);
      for (const key of ['group_id', 'choice_id', 'item_id']) expect(ofA).not.toContain(key);
    });
  });
});
