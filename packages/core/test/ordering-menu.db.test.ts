import { readOrderingMenu, searchOrderingMenu } from '@fluvo/core';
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
import { OrderingMenuSchema, type OrderingMenu } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OfferPricing } from '../src/offer-pricing.js';
import { resolveOrderLines } from '../src/order-lines.js';

// Diese Pruefung fragt, ob eine Position angenommen wird, nicht was sie kostet: ohne Angebote, also zum Kartenpreis.
// Tag und Bestellart sind fest, sie wirken ohne Angebot nicht.
const NO_OFFERS: OfferPricing = {
  offers: [],
  is_holiday: false,
  on: { business_date: '2026-10-06', order_type: 'pickup' },
};

// Die Karte zum Bestellen: Kategorien → Artikel → Groessen → Extras mit Aufpreis je Groesse.
// Archivierte Artikel und Extras fehlen, „aus" bleibt sichtbar, ein fehlender Aufpreis heisst: dieses
// Paar ist nicht bestellbar und steht mit Grund unter `incomplete`. Ein Artikel ohne Groesse oder mit
// verletzter Pflege faellt einzeln heraus und steht dort nur mit ID und Grund.
// Eigenschaft: Was die Karte als bestellbar zeigt, nimmt `resolveOrderLines` an — und nur das. Es gibt
// keine zweite Regelsammlung. Erfundene, erkennbar unechte Testdaten.

const ARCHIVED = '2026-10-01T00:00:00.000Z';

// Eine ID, die Postgres als uuid speichert, die aber keine RFC-Version und -Variante traegt.
function plainId(): string {
  const raw = randomUUID();
  return `${raw.slice(0, 14)}0${raw.slice(15, 19)}0${raw.slice(20)}`;
}

type Seeded = {
  readonly tenantId: string;
  readonly categories: { readonly pizza: string; readonly drinks: string };
  readonly margherita: { id: string; small: string; large: string; onion: string; cheese: string };
  readonly salami: { id: string; standard: string };
  readonly tonno: { id: string; standard: string; cheese: string };
  readonly cola: { id: string; standard: string };
  readonly archivedItem: string;
  readonly archivedOption: string;
  readonly noSize: string;
  // Pflicht-Auswahl (ADR 0055): „Teig“ mit zwei aktiven und einer entfernten Option; ein Gericht, dessen einzige
  // Option entfernt ist, steht nicht auf der Karte.
  readonly calzone: {
    id: string;
    standard: string;
    group: string;
    thin: string;
    thick: string;
    gone: string;
  };
  readonly noChoice: string;
};

async function seedMenuFor(migrator: DbClient, label: string): Promise<Seeded> {
  const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
  const t = tenant.id;
  const menuId = await seedMenu(migrator, t);
  const drinks = await seedCategory(migrator, t, menuId, {
    name: 'Getränke (erfunden)',
    sortOrder: 1,
  });
  const pizza = await seedCategory(migrator, t, menuId, { name: 'Pizza (erfunden)', sortOrder: 0 });
  const empty = await seedCategory(migrator, t, menuId, { name: 'Leer (erfunden)', sortOrder: 2 });

  const margherita = await seedItem(migrator, t, pizza, {
    name: 'Pizza Margherita (erfunden)',
    itemNumber: '23',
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
    // Zwiebeln nur fuer „klein" gepflegt: „groß" + Zwiebeln ist nicht bestellbar.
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

  // Ein entfernter Preis (ADR 0054): Die Groesse „Party" hat fuer Margherita keinen gueltigen Preis mehr, ihr alter
  // Aufpreis bleibt stehen. Weder Karte noch Kern bieten sie an.
  const party = await seedVariant(migrator, t, margherita, {
    name: 'Party',
    priceCents: 1890,
    sortOrder: 2,
    archivedAt: ARCHIVED,
  });
  await seedOptionVariantPrice(migrator, t, {
    itemId: margherita,
    optionId: cheese,
    variantId: party,
    surchargeCents: 250,
  });

  const salami = await seedItem(migrator, t, pizza, {
    name: 'Pizza Salami (erfunden)',
    itemNumber: '7',
    sortOrder: 0,
  });
  const salamiStandard = await seedVariant(migrator, t, salami, {
    name: 'Standard',
    priceCents: 900,
  });

  const tonno = await seedItem(migrator, t, pizza, {
    name: 'Pizza Tonno (erfunden)',
    sortOrder: 2,
    available: false,
  });
  const tonnoStandard = await seedVariant(migrator, t, tonno, {
    name: 'Standard',
    priceCents: 1100,
  });
  const tonnoCheese = await seedOption(migrator, t, tonno, { name: 'Extra Käse (erfunden)' });
  await seedOptionVariantPrice(migrator, t, {
    itemId: tonno,
    optionId: tonnoCheese,
    variantId: tonnoStandard,
    surchargeCents: 100,
  });

  const cola = await seedItem(migrator, t, drinks, {
    name: 'Cola (erfunden)',
    itemNumber: '90',
    taxRate: 'reduced',
  });
  const colaStandard = await seedVariant(migrator, t, cola, { name: '0,33 l', priceCents: 250 });

  const archivedItem = await seedItem(migrator, t, empty, {
    name: 'Alte Pizza (erfunden)',
    archivedAt: ARCHIVED,
  });
  await seedVariant(migrator, t, archivedItem, { name: 'Standard', priceCents: 800 });

  const noSize = await seedItem(migrator, t, drinks, {
    name: 'Ohne Größe (erfunden)',
    sortOrder: 5,
  });

  const calzone = await seedItem(migrator, t, pizza, {
    name: 'Calzone (erfunden)',
    itemNumber: '30',
    sortOrder: 6,
  });
  const calzoneStandard = await seedVariant(migrator, t, calzone, {
    name: 'Standard',
    priceCents: 1050,
  });
  const dough = await seedChoiceGroup(migrator, t, calzone, { name: 'Teig' });
  const thin = await seedChoice(migrator, t, { itemId: calzone, groupId: dough, name: 'dünn' });
  const thick = await seedChoice(migrator, t, {
    itemId: calzone,
    groupId: dough,
    name: 'dick',
    surchargeCents: 50,
    sortOrder: 1,
  });
  const goneChoice = await seedChoice(migrator, t, {
    itemId: calzone,
    groupId: dough,
    name: 'Vollkorn',
    sortOrder: 2,
    archivedAt: ARCHIVED,
  });
  const noChoice = await seedItem(migrator, t, pizza, {
    name: 'Calzone leer (erfunden)',
    itemNumber: '31',
    sortOrder: 7,
  });
  await seedVariant(migrator, t, noChoice, { name: 'Standard', priceCents: 1050 });
  const emptyGroup = await seedChoiceGroup(migrator, t, noChoice, { name: 'Teig' });
  await seedChoice(migrator, t, {
    itemId: noChoice,
    groupId: emptyGroup,
    name: 'dünn',
    archivedAt: ARCHIVED,
  });

  return {
    tenantId: t,
    calzone: {
      id: calzone,
      standard: calzoneStandard,
      group: dough,
      thin,
      thick,
      gone: goneChoice,
    },
    noChoice,
    categories: { pizza, drinks },
    margherita: { id: margherita, small, large, onion, cheese },
    salami: { id: salami, standard: salamiStandard },
    tonno: { id: tonno, standard: tonnoStandard, cheese: tonnoCheese },
    cola: { id: cola, standard: colaStandard },
    archivedItem,
    archivedOption: olives,
    noSize,
  };
}

type RawCombo = {
  item_id: string;
  variant_id: string;
  option_ids: string[];
  choice_ids: string[];
};

// Alle Kombinationen aus der Datenbank, auch archivierte: je Groesse ohne Extra, mit je einem Extra und
// mit allen Extras des Artikels.
async function allCombos(migrator: DbClient, tenantId: string): Promise<RawCombo[]> {
  return runAsTenant(migrator, tenantId, async () => {
    const variants = await migrator.query<{ item_id: string; id: string }>(
      `select item_id, id from menu_item_variants`,
    );
    const options = await migrator.query<{ item_id: string; id: string }>(
      `select item_id, id from menu_options`,
    );
    const choices = await migrator.query<{ item_id: string; id: string }>(
      `select item_id, id from menu_item_choices`,
    );
    const combos: RawCombo[] = [];
    for (const v of variants.rows) {
      const own = options.rows.filter((o) => o.item_id === v.item_id).map((o) => o.id);
      // Je Wahl: keine, jede einzeln (auch entfernte) und zwei aus derselben Gruppe.
      const picks = choices.rows.filter((c) => c.item_id === v.item_id).map((c) => c.id);
      const choiceSets = [
        [],
        ...picks.map((c) => [c]),
        ...(picks.length > 1 ? [picks.slice(0, 2)] : []),
      ];
      for (const choice_ids of choiceSets) {
        const base = { item_id: v.item_id, variant_id: v.id, choice_ids };
        combos.push({ ...base, option_ids: [] });
        for (const o of own) combos.push({ ...base, option_ids: [o] });
        if (own.length > 1) combos.push({ ...base, option_ids: own });
      }
    }
    return combos;
  });
}

// Bestellbar laut Karte: Artikel sichtbar und nicht „aus", Groesse gelistet, jedes Extra mit Aufpreis
// fuer genau diese Groesse.
function orderableByMenu(menu: OrderingMenu, combo: RawCombo): boolean {
  const item = menu.categories.flatMap((c) => c.items).find((i) => i.id === combo.item_id);
  if (item === undefined || !item.available) return false;
  if (!item.variants.some((v) => v.id === combo.variant_id)) return false;
  // Je Wahlgruppe genau eine angebotene Option, keine sonst (ADR 0055).
  const offered = item.choice_groups.flatMap((g) => g.choices.map((c) => c.id));
  if (!combo.choice_ids.every((id) => offered.includes(id))) return false;
  if (
    !item.choice_groups.every(
      (g) => g.choices.filter((c) => combo.choice_ids.includes(c.id)).length === 1,
    )
  ) {
    return false;
  }
  return combo.option_ids.every((optionId) =>
    item.options
      .find((o) => o.id === optionId)
      ?.surcharges.some((s) => s.variant_id === combo.variant_id),
  );
}

describe('readOrderingMenu', () => {
  let migrator: DbClient;
  let a: Seeded;
  let b: Seeded;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedMenuFor(migrator, 'Karte A');
    // B fuehrt dieselben Artikelnummern.
    b = await seedMenuFor(migrator, 'Karte B');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function menuOf(tenantId: string): Promise<OrderingMenu> {
    return withTenant(tenantId, (tx) => readOrderingMenu(tx));
  }

  it('groups items by category with sizes and extras priced per size, in their sort order', async () => {
    const menu = await menuOf(a.tenantId);
    expect(menu).toEqual({
      categories: [
        {
          id: a.categories.pizza,
          name: 'Pizza (erfunden)',
          items: [
            {
              id: a.salami.id,
              item_number: '7',
              name: 'Pizza Salami (erfunden)',
              available: true,
              variants: [{ id: a.salami.standard, name: 'Standard', price_cents: 900 }],
              options: [],
              ingredients: [],
              choice_groups: [],
            },
            {
              id: a.margherita.id,
              item_number: '23',
              name: 'Pizza Margherita (erfunden)',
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
              ingredients: [],
              choice_groups: [],
            },
            {
              id: a.tonno.id,
              item_number: null,
              name: 'Pizza Tonno (erfunden)',
              available: false,
              variants: [{ id: a.tonno.standard, name: 'Standard', price_cents: 1100 }],
              options: [
                {
                  id: a.tonno.cheese,
                  name: 'Extra Käse (erfunden)',
                  surcharges: [{ variant_id: a.tonno.standard, surcharge_cents: 100 }],
                },
              ],
              ingredients: [],
              choice_groups: [],
            },
            {
              id: a.calzone.id,
              item_number: '30',
              name: 'Calzone (erfunden)',
              available: true,
              variants: [{ id: a.calzone.standard, name: 'Standard', price_cents: 1050 }],
              options: [],
              ingredients: [],
              // Nur aktive Optionen, in ihrer Reihenfolge (ADR 0055).
              choice_groups: [
                {
                  id: expect.any(String),
                  name: 'Teig',
                  choices: [
                    { id: a.calzone.thin, name: 'dünn', surcharge_cents: 0 },
                    { id: a.calzone.thick, name: 'dick', surcharge_cents: 50 },
                  ],
                },
              ],
            },
          ],
        },
        {
          id: a.categories.drinks,
          name: 'Getränke (erfunden)',
          items: [
            {
              id: a.cola.id,
              item_number: '90',
              name: 'Cola (erfunden)',
              available: true,
              variants: [{ id: a.cola.standard, name: '0,33 l', price_cents: 250 }],
              options: [],
              ingredients: [],
              choice_groups: [],
            },
          ],
        },
      ],
      incomplete: [
        { item_id: a.margherita.id, option_id: a.margherita.onion, problem: 'surcharge_missing' },
        { item_id: a.noChoice, problem: 'no_choice' },
        { item_id: a.noSize, problem: 'no_size' },
      ],
    });
  });

  it('never shows archived items, archived extras or the menu of another tenant', async () => {
    const text = JSON.stringify(await menuOf(a.tenantId));
    for (const hidden of [a.archivedItem, a.archivedOption, b.margherita.id, b.noSize]) {
      expect(text).not.toContain(hidden);
    }
    // Namen sind bei A und B gleich — gezaehlt wird ueber IDs, auch von Kategorie, Groesse und Extra.
    const ofB = [
      b.categories.pizza,
      b.categories.drinks,
      b.margherita.small,
      b.margherita.large,
      b.margherita.onion,
      b.margherita.cheese,
      b.salami.standard,
      b.tonno.standard,
      b.tonno.cheese,
      b.cola.standard,
      // Pflicht-Auswahl von B (ADR 0055): Gruppe und Optionen nie in der Karte von A.
      b.calzone.id,
      b.calzone.group,
      b.calzone.thin,
      b.calzone.thick,
    ];
    for (const hidden of ofB) expect(text).not.toContain(hidden);
  });

  it('offers exactly the combinations that resolveOrderLines accepts', async () => {
    const menu = await menuOf(a.tenantId);
    // Auch die Kombinationen von B: fuer A nie bestellbar und nie angenommen.
    const combos = [
      ...(await allCombos(migrator, a.tenantId)),
      ...(await allCombos(migrator, b.tenantId)),
    ];
    expect(combos.length).toBeGreaterThan(20);
    const mismatches: string[] = [];
    for (const combo of combos) {
      const expected = orderableByMenu(menu, combo);
      const resolved = await withTenant(a.tenantId, (tx) =>
        resolveOrderLines(tx, [{ ...combo, quantity: 1 }], NO_OFFERS),
      );
      if (resolved.ok !== expected) {
        mismatches.push(`${JSON.stringify(combo)}: Karte ${expected}, Kern ${resolved.ok}`);
        continue;
      }
      if (!resolved.ok) continue;
      // Bestellbar: Einzelpreis und jeder Aufpreis wie auf der Karte.
      const item = menu.categories.flatMap((c) => c.items).find((i) => i.id === combo.item_id);
      const size = item?.variants.find((v) => v.id === combo.variant_id);
      const line = resolved.lines[0];
      if (line?.unit_price_cents !== size?.price_cents) {
        mismatches.push(
          `${JSON.stringify(combo)}: Preis Karte ${size?.price_cents}, Kern ${line?.unit_price_cents}`,
        );
      }
      for (const optionId of combo.option_ids) {
        const onMenu = item?.options
          .find((o) => o.id === optionId)
          ?.surcharges.find((x) => x.variant_id === combo.variant_id)?.surcharge_cents;
        const inCore = line?.options?.find((o) => o.id === optionId)?.surcharge_cents;
        if (onMenu !== inCore) {
          mismatches.push(`${JSON.stringify(combo)}: Aufpreis Karte ${onMenu}, Kern ${inCore}`);
        }
      }
    }
    expect(mismatches).toEqual([]);
    // Die Eigenschaft prueft beide Seiten: es gibt bestellbare und nicht bestellbare Kombinationen.
    const verdicts = combos.map((c) => orderableByMenu(menu, c));
    expect(verdicts).toContain(true);
    expect(verdicts).toContain(false);
  });

  it('leaves out a badly maintained item on its own and names it with its reason', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Fehlpflege (erfunden)' });
    const t = tenant.id;
    const menuId = await seedMenu(migrator, t);
    const pizza = await seedCategory(migrator, t, menuId, { name: 'Pizza (erfunden)' });
    const good = await seedItem(migrator, t, pizza, { name: 'Pizza Gut (erfunden)' });
    await seedVariant(migrator, t, good, { name: 'Standard', priceCents: 900 });
    const unnamed = await seedItem(migrator, t, pizza, { name: '', sortOrder: 1 });
    await seedVariant(migrator, t, unnamed, { name: 'Standard', priceCents: 900 });
    const negative = await seedItem(migrator, t, pizza, {
      name: 'Pizza Kaputt (erfunden)',
      sortOrder: 2,
    });
    await seedVariant(migrator, t, negative, { name: 'Standard', priceCents: -424242 });
    // Ein kaputtes Extra nimmt nur sich selbst weg, nicht den Artikel.
    const unnamedOption = await seedOption(migrator, t, good, { name: '' });
    // Eine Kategorie ohne Namen nimmt nur ihre Artikel weg, nicht die Karte.
    const unnamedCategory = await seedCategory(migrator, t, menuId, { name: '', sortOrder: 1 });
    const hidden = await seedItem(migrator, t, unnamedCategory, {
      name: 'Pizza Versteckt (erfunden)',
    });
    await seedVariant(migrator, t, hidden, { name: 'Standard', priceCents: 900 });

    const issues: { entry: unknown; issues: unknown }[] = [];
    const menu = await withTenant(t, (tx) =>
      readOrderingMenu(tx, { onInvalid: (entry, found) => issues.push({ entry, issues: found }) }),
    );
    expect(menu.categories.flatMap((c) => c.items).map((i) => i.id)).toEqual([good]);
    expect(menu.categories[0]?.items[0]?.options).toEqual([]);
    expect(menu.incomplete).toEqual([
      { item_id: good, option_id: unnamedOption, problem: 'invalid_option' },
      { item_id: unnamed, problem: 'invalid_item' },
      { item_id: negative, problem: 'invalid_item' },
      { item_id: hidden, category_id: unnamedCategory, problem: 'invalid_category' },
    ]);
    expect(JSON.stringify(menu)).not.toContain('424242');
    // Fuers Log: je Fehlpflege die Feldpfade und Zod-Codes, nie die Werte.
    expect(issues).toEqual([
      {
        entry: { item_id: good, option_id: unnamedOption, problem: 'invalid_option' },
        issues: [{ path: 'name', code: 'too_small' }],
      },
      {
        entry: { item_id: unnamed, problem: 'invalid_item' },
        issues: [{ path: 'name', code: 'too_small' }],
      },
      {
        entry: { item_id: negative, problem: 'invalid_item' },
        issues: [{ path: 'variants.0.price_cents', code: 'too_small' }],
      },
      {
        entry: { item_id: hidden, category_id: unnamedCategory, problem: 'invalid_category' },
        issues: [{ path: 'name', code: 'too_small' }],
      },
    ]);

    const found = await withTenant(t, (tx) => searchOrderingMenu(tx, 'pizza'));
    expect(found.map((s) => s.item_id)).toEqual([good]);
  });

  it('suggests only items that stand orderable on the menu', async () => {
    const byName = await withTenant(a.tenantId, (tx) => searchOrderingMenu(tx, 'pizza'));
    // Margherita, Salami und Tonno („aus", aber auf der Karte); nicht die archivierte Pizza.
    expect(byName.map((s) => s.item_id)).toEqual([a.margherita.id, a.salami.id, a.tonno.id]);
    const withoutSize = await withTenant(a.tenantId, (tx) => searchOrderingMenu(tx, 'ohne'));
    expect(withoutSize).toEqual([]);
    const byNumber = await withTenant(a.tenantId, (tx) => searchOrderingMenu(tx, '23'));
    expect(byNumber).toEqual([
      {
        item_id: a.margherita.id,
        name: 'Pizza Margherita (erfunden)',
        item_number: '23',
        available: true,
      },
    ]);
    // „aus" sieht die Annahme schon im Vorschlag.
    expect(byName.map((s) => s.available)).toEqual([true, true, false]);
  });

  it('keeps items whose ids PostgreSQL accepts but that carry no RFC version', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Alte IDs (erfunden)' });
    const t = tenant.id;
    const menuId = await seedMenu(migrator, t);
    const category = await seedCategory(migrator, t, menuId, {
      id: plainId(),
      name: 'Pizza (erfunden)',
    });
    const item = await seedItem(migrator, t, category, {
      id: plainId(),
      name: 'Pizza Alt (erfunden)',
    });
    const size = await seedVariant(migrator, t, item, {
      id: plainId(),
      name: 'klein',
      priceCents: 750,
    });
    const extra = await seedOption(migrator, t, item, { id: plainId(), name: 'Extra (erfunden)' });
    await seedOptionVariantPrice(migrator, t, {
      itemId: item,
      optionId: extra,
      variantId: size,
      surchargeCents: 50,
    });
    const noSize = await seedItem(migrator, t, category, {
      id: plainId(),
      name: 'Ohne Größe (erfunden)',
      sortOrder: 1,
    });

    const menu = await menuOf(t);
    expect(menu.categories.map((c) => c.id)).toEqual([category]);
    expect(menu.categories[0]?.items).toEqual([
      {
        id: item,
        item_number: null,
        name: 'Pizza Alt (erfunden)',
        available: true,
        variants: [{ id: size, name: 'klein', price_cents: 750 }],
        options: [
          {
            id: extra,
            name: 'Extra (erfunden)',
            surcharges: [{ variant_id: size, surcharge_cents: 50 }],
          },
        ],
        ingredients: [],
        choice_groups: [],
      },
    ]);
    expect(menu.incomplete).toEqual([{ item_id: noSize, problem: 'no_size' }]);
    expect(OrderingMenuSchema.safeParse(menu).success).toBe(true);
  });

  it('takes a whole item off the menu when one of its sizes is broken', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Größe (erfunden)' });
    const t = tenant.id;
    const menuId = await seedMenu(migrator, t);
    const category = await seedCategory(migrator, t, menuId, { name: 'Pizza (erfunden)' });
    const item = await seedItem(migrator, t, category, { name: 'Pizza Zwei Größen (erfunden)' });
    await seedVariant(migrator, t, item, { name: 'klein', priceCents: 750 });
    await seedVariant(migrator, t, item, { name: '', priceCents: 1050, sortOrder: 1 });

    const found: unknown[] = [];
    const menu = await withTenant(t, (tx) =>
      readOrderingMenu(tx, { onInvalid: (_entry, issues) => found.push(issues) }),
    );
    expect(menu.categories).toEqual([]);
    expect(menu.incomplete).toEqual([{ item_id: item, problem: 'invalid_item' }]);
    expect(found).toEqual([[{ path: 'variants.1.name', code: 'too_small' }]]);
  });
});
