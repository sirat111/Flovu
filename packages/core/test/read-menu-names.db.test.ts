import { readMenuNames } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  recordStatements,
  runAsTenant,
  seedCategory,
  seedChoice,
  seedChoiceGroup,
  seedComboOffer,
  seedDailyPriceOffer,
  seedIngredient,
  seedItem,
  seedMenu,
  seedOption,
  seedOptionVariantPrice,
  seedTenant,
  seedVariant,
  tenantBindingOf,
  tenantTableNames,
  type DbClient,
} from '@fluvo/db/testing';
import { AgentSpecSchema, MenuNamesSchema, type MenuNames } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Die Namensliste der Karte gegen echtes PostgreSQL als `fluvo_app` (ADR 0068 Punkt 3): Namen von Gerichten, Größen,
// Wahlen, Extras, Kombis und Kategorien, ohne Preise, Verfügbarkeit, Beschreibungen und Allergene. Archiviertes fehlt, „gerade nicht
// verfügbar“ und ausgeschaltete Kombis bleiben. Gleiche Namen sind ein Eintrag, die Reihenfolge ist fest. Restaurant B
// mit einem gleich benannten Gericht sieht nur seine Karte. Erfundene Namen und Daten.

const ARCHIVED = '2026-11-01T00:00:00.000Z';
const SALAMI_SMALL_CENTS = 1234;
const SALAMI_LARGE_CENTS = 1567;

let migrator: DbClient;
let tenantTables: ReadonlySet<string>;
let a: string;
let b: string;

async function seedRestaurantA(): Promise<string> {
  const t = (await seedTenant(migrator, { name: 'Namen A (erfunden)' })).id;
  const menu = await seedMenu(migrator, t);
  const pizza = await seedCategory(migrator, t, menu, { name: 'Pizza (erfunden)', sortOrder: 0 });
  const drinks = await seedCategory(migrator, t, menu, {
    name: 'Getränke (erfunden)',
    sortOrder: 1,
  });

  // Eine entfernte Kategorie und eine ohne Gericht sagt kein Gast.
  const old = await seedCategory(migrator, t, menu, { name: 'Altes (erfunden)', sortOrder: 2 });
  await seedItem(migrator, t, old, { name: 'Altes Gericht (erfunden)', archivedAt: ARCHIVED });
  await runAsTenant(migrator, t, async () => {
    await migrator.query(`update menu_categories set archived_at = $1 where id = $2`, [
      ARCHIVED,
      old,
    ]);
  });
  await seedCategory(migrator, t, menu, { name: 'Leeres (erfunden)', sortOrder: 3 });

  const salami = await seedItem(migrator, t, pizza, {
    name: 'Pizza Salami (erfunden)',
    allergens: ['gluten'],
  });
  const salamiSmall = await seedVariant(migrator, t, salami, {
    name: 'klein',
    priceCents: SALAMI_SMALL_CENTS,
  });
  const salamiLarge = await seedVariant(migrator, t, salami, {
    name: 'groß',
    priceCents: SALAMI_LARGE_CENTS,
    sortOrder: 1,
  });
  // Eine Größe, die nur noch eine entfernte Variante trägt, sagt kein Gast mehr.
  await seedVariant(migrator, t, salami, {
    name: 'Familie (erfunden)',
    sortOrder: 2,
    archivedAt: ARCHIVED,
  });
  await seedIngredient(migrator, t, salami, { name: 'Champignons (erfunden)' });

  // Gerade nicht verfügbar: bleibt in der Liste.
  const tonno = await seedItem(migrator, t, pizza, {
    name: 'Pizza Tonno (erfunden)',
    available: false,
  });
  const tonnoSmall = await seedVariant(migrator, t, tonno, { name: 'klein' });

  const extra = async (itemId: string, variantId: string, name: string) => {
    const optionId = await seedOption(migrator, t, itemId, { name });
    await seedOptionVariantPrice(migrator, t, { itemId, optionId, variantId, surchargeCents: 150 });
  };
  await extra(salami, salamiSmall, 'Oliven (erfunden)');
  await seedOptionVariantPrice(migrator, t, {
    itemId: salami,
    optionId: await seedOption(migrator, t, salami, { name: 'Extra Käse (erfunden)' }),
    variantId: salamiLarge,
    surchargeCents: 200,
  });
  await extra(tonno, tonnoSmall, 'Oliven (erfunden)');
  await seedOption(migrator, t, salami, { name: 'Extra Weg (erfunden)', archivedAt: ARCHIVED });

  const dough = await seedChoiceGroup(migrator, t, tonno, { name: 'Teig (erfunden)' });
  await seedChoice(migrator, t, { itemId: tonno, groupId: dough, name: 'dünn (erfunden)' });
  await seedChoice(migrator, t, {
    itemId: tonno,
    groupId: dough,
    name: 'oliven (erfunden)',
    sortOrder: 1,
  });
  await seedChoice(migrator, t, {
    itemId: tonno,
    groupId: dough,
    name: 'Alt-Teig (erfunden)',
    sortOrder: 2,
    archivedAt: ARCHIVED,
  });
  const crust = await seedChoiceGroup(migrator, t, tonno, {
    name: 'Rand (erfunden)',
    sortOrder: 1,
    archivedAt: ARCHIVED,
  });
  await seedChoice(migrator, t, { itemId: tonno, groupId: crust, name: 'Käserand (erfunden)' });

  // Ein entferntes Gericht mit allem, was daran hängt.
  const gone = await seedItem(migrator, t, pizza, {
    name: 'Pizza Alt (erfunden)',
    archivedAt: ARCHIVED,
  });
  await seedVariant(migrator, t, gone, { name: 'Party (erfunden)', sortOrder: 3 });
  await seedOption(migrator, t, gone, { name: 'Extra Altpizza (erfunden)' });

  // Ein Gericht ohne Größen: sein Einheitspreis heißt „Standard“ und ist keine Größe.
  const water = await seedItem(migrator, t, drinks, { name: 'Wasser (erfunden)' });
  await seedVariant(migrator, t, water, { name: 'Standard' });

  await seedComboOffer(migrator, t, { name: 'Kombi Abend (erfunden)' });
  await seedComboOffer(migrator, t, { name: 'Kombi Pause (erfunden)', active: false });
  await seedComboOffer(migrator, t, { name: 'Kombi Alt (erfunden)', archivedAt: ARCHIVED });
  await seedDailyPriceOffer(migrator, t, { name: 'Pizzatag (erfunden)' });
  return t;
}

async function seedRestaurantB(): Promise<string> {
  const t = (await seedTenant(migrator, { name: 'Namen B (erfunden)' })).id;
  const menu = await seedMenu(migrator, t);
  const pizza = await seedCategory(migrator, t, menu, { name: 'Pizza (erfunden)' });
  const salami = await seedItem(migrator, t, pizza, { name: 'Pizza Salami (erfunden)' });
  await seedVariant(migrator, t, salami, { name: 'mittel (erfunden)' });
  const own = await seedItem(migrator, t, pizza, { name: 'Pizza Fremd (erfunden)' });
  await seedVariant(migrator, t, own, { name: 'mittel (erfunden)' });
  await seedOption(migrator, t, own, { name: 'Extra Fremd (erfunden)' });
  await seedComboOffer(migrator, t, { name: 'Kombi Fremd (erfunden)' });
  return t;
}

const read = (tenantId: string): Promise<MenuNames> =>
  withTenant(tenantId, (tx) => readMenuNames(tx));

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantTables = await tenantTableNames(migrator);
  a = await seedRestaurantA();
  b = await seedRestaurantB();
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('readMenuNames', () => {
  it('lists the spoken names of the menu, merged and in a fixed order', async () => {
    expect(await read(a)).toEqual([
      { name: 'dünn (erfunden)', kinds: ['choice'] },
      { name: 'Extra Käse (erfunden)', kinds: ['extra'] },
      { name: 'Getränke (erfunden)', kinds: ['category'] },
      { name: 'groß', kinds: ['size'] },
      { name: 'klein', kinds: ['size'] },
      { name: 'Kombi Abend (erfunden)', kinds: ['combo'] },
      { name: 'Kombi Pause (erfunden)', kinds: ['combo'] },
      { name: 'Oliven (erfunden)', kinds: ['choice', 'extra'] },
      { name: 'Pizza (erfunden)', kinds: ['category'] },
      { name: 'Pizza Salami (erfunden)', kinds: ['item'] },
      { name: 'Pizza Tonno (erfunden)', kinds: ['item'] },
      { name: 'Wasser (erfunden)', kinds: ['item'] },
    ]);
  });

  it('returns the same list on every read', async () => {
    expect(await read(a)).toEqual(await read(a));
  });

  it('carries no price, availability, allergen or ID', async () => {
    const names = await read(a);
    expect(MenuNamesSchema.parse(names)).toEqual(names);
    const text = JSON.stringify(names);
    for (const secret of [String(SALAMI_SMALL_CENTS), String(SALAMI_LARGE_CENTS), 'gluten']) {
      expect(text).not.toContain(secret);
    }
    expect(text).not.toMatch(/available|price|allergen|[0-9a-f]{8}-[0-9a-f]{4}/);
  });

  it('leaves out what is archived and what a guest does not order by name', async () => {
    const names = (await read(a)).map((entry) => entry.name);
    for (const absent of [
      'Pizza Alt (erfunden)',
      'Party (erfunden)',
      'Extra Altpizza (erfunden)',
      'Extra Weg (erfunden)',
      'Familie (erfunden)',
      'Alt-Teig (erfunden)',
      'Käserand (erfunden)',
      'Kombi Alt (erfunden)',
      'Pizzatag (erfunden)',
      'Altes (erfunden)',
      'Leeres (erfunden)',
      'Teig (erfunden)',
      'Champignons (erfunden)',
      'Standard',
    ]) {
      expect(names).not.toContain(absent);
    }
  });

  it('keeps an item that is switched off right now', async () => {
    await runAsTenant(migrator, a, async () => {
      await migrator.query(`update menu_items set available = false where name = $1`, [
        'Pizza Salami (erfunden)',
      ]);
    });
    try {
      expect((await read(a)).map((entry) => entry.name)).toContain('Pizza Salami (erfunden)');
    } finally {
      await runAsTenant(migrator, a, async () => {
        await migrator.query(`update menu_items set available = true where name = $1`, [
          'Pizza Salami (erfunden)',
        ]);
      });
    }
  });

  it('shows restaurant B only its own names, even where a name is the same', async () => {
    expect(await read(b)).toEqual([
      { name: 'Extra Fremd (erfunden)', kinds: ['extra'] },
      { name: 'Kombi Fremd (erfunden)', kinds: ['combo'] },
      { name: 'mittel (erfunden)', kinds: ['size'] },
      { name: 'Pizza (erfunden)', kinds: ['category'] },
      { name: 'Pizza Fremd (erfunden)', kinds: ['item'] },
      { name: 'Pizza Salami (erfunden)', kinds: ['item'] },
    ]);
    const seenByA = (await read(a)).map((entry) => entry.name);
    for (const foreign of [
      'Extra Fremd (erfunden)',
      'Kombi Fremd (erfunden)',
      'mittel (erfunden)',
      'Pizza Fremd (erfunden)',
    ]) {
      expect(seenByA).not.toContain(foreign);
    }
  });

  it('reads A and B one after the other on the same pool without leaking the tenant', async () => {
    const first = await read(a);
    const second = await read(b);
    expect(await read(a)).toEqual(first);
    expect(second.map((entry) => entry.name)).not.toContain('Wasser (erfunden)');
  });

  it('binds every tenant table it reads to the tenant in the text of the query', async () => {
    const statements = await withTenant(a, async (tx) => {
      const recording = recordStatements(tx);
      await readMenuNames(recording.tx);
      return recording.statements;
    });
    const bindings = statements.map((s) => tenantBindingOf(s, tenantTables));
    const reads = new Set(bindings.flatMap((binding) => binding.reads.map((r) => r.table)));
    expect([...reads]).toEqual(
      expect.arrayContaining([
        'menu_items',
        'menu_item_variants',
        'menu_category_sizes',
        'menu_options',
        'menu_item_choice_groups',
        'menu_item_choices',
        'offers',
        'menu_categories',
      ]),
    );
    expect(bindings.flatMap((binding) => binding.unbound.map((r) => r.table))).toEqual([]);
  });
});

// Gleiche Namen bei zwei Restaurants, je bei einem entfernt und beim anderen aktiv: Größe, Extra, Wahl und Kombi. Jedes
// Restaurant sieht nur, was bei ihm selbst aktiv ist.
describe('readMenuNames — the same names archived at one restaurant and active at the other', () => {
  let c: string;
  let d: string;
  interface Names {
    readonly size: string;
    readonly extra: string;
    readonly choice: string;
    readonly combo: string;
  }
  const ONE: Names = {
    size: 'Größe Eins (erfunden)',
    extra: 'Extra Eins (erfunden)',
    choice: 'Wahl Eins (erfunden)',
    combo: 'Kombi Eins (erfunden)',
  };
  const TWO: Names = {
    size: 'Größe Zwei (erfunden)',
    extra: 'Extra Zwei (erfunden)',
    choice: 'Wahl Zwei (erfunden)',
    combo: 'Kombi Zwei (erfunden)',
  };

  async function seedMirror(name: string, active: Names, gone: Names): Promise<string> {
    const t = (await seedTenant(migrator, { name })).id;
    const menu = await seedMenu(migrator, t);
    const pizza = await seedCategory(migrator, t, menu, { name: 'Pizza (erfunden)' });
    const item = await seedItem(migrator, t, pizza, { name: 'Pizza Gleich (erfunden)' });
    await seedVariant(migrator, t, item, { name: active.size });
    await seedVariant(migrator, t, item, { name: gone.size, sortOrder: 1 });
    await runAsTenant(migrator, t, async () => {
      await migrator.query(`update menu_category_sizes set archived_at = $1 where name = $2`, [
        ARCHIVED,
        gone.size,
      ]);
    });
    await seedOption(migrator, t, item, { name: active.extra });
    await seedOption(migrator, t, item, { name: gone.extra, archivedAt: ARCHIVED });
    const group = await seedChoiceGroup(migrator, t, item, { name: 'Sorte (erfunden)' });
    await seedChoice(migrator, t, { itemId: item, groupId: group, name: active.choice });
    await seedChoice(migrator, t, {
      itemId: item,
      groupId: group,
      name: gone.choice,
      sortOrder: 1,
      archivedAt: ARCHIVED,
    });
    await seedComboOffer(migrator, t, { name: active.combo });
    await seedComboOffer(migrator, t, { name: gone.combo, archivedAt: ARCHIVED });
    return t;
  }

  beforeAll(async () => {
    c = await seedMirror('Namen C (erfunden)', ONE, TWO);
    d = await seedMirror('Namen D (erfunden)', TWO, ONE);
  });

  it('shows C only what is active at C', async () => {
    expect(await read(c)).toEqual([
      { name: 'Extra Eins (erfunden)', kinds: ['extra'] },
      { name: 'Größe Eins (erfunden)', kinds: ['size'] },
      { name: 'Kombi Eins (erfunden)', kinds: ['combo'] },
      { name: 'Pizza (erfunden)', kinds: ['category'] },
      { name: 'Pizza Gleich (erfunden)', kinds: ['item'] },
      { name: 'Wahl Eins (erfunden)', kinds: ['choice'] },
    ]);
  });

  it('shows D only what is active at D', async () => {
    expect(await read(d)).toEqual([
      { name: 'Extra Zwei (erfunden)', kinds: ['extra'] },
      { name: 'Größe Zwei (erfunden)', kinds: ['size'] },
      { name: 'Kombi Zwei (erfunden)', kinds: ['combo'] },
      { name: 'Pizza (erfunden)', kinds: ['category'] },
      { name: 'Pizza Gleich (erfunden)', kinds: ['item'] },
      { name: 'Wahl Zwei (erfunden)', kinds: ['choice'] },
    ]);
  });
});

// Aus kopierten PDF-Karten kommen Silbentrennstriche und Zeichen ohne Breite mit. Sie dürfen die Namensliste des ganzen
// Restaurants nicht unbrauchbar machen.
describe('readMenuNames — invisible characters in stored names', () => {
  it('drops them, and a name made only of them, so that the list stays valid', async () => {
    const t = (await seedTenant(migrator, { name: 'Namen E (erfunden)' })).id;
    const menu = await seedMenu(migrator, t);
    const pizza = await seedCategory(migrator, t, menu, { name: 'Pizza (erfunden)' });
    const item = await seedItem(migrator, t, pizza, { name: 'Pizza Wei­ch (erfunden)' });
    await seedVariant(migrator, t, item, { name: 'klein' });
    await seedOption(migrator, t, item, { name: 'Extra​ Käse (erfunden)' });
    await seedOption(migrator, t, item, { name: '​­' });
    const names = await read(t);
    expect(names).toEqual([
      { name: 'Extra Käse (erfunden)', kinds: ['extra'] },
      { name: 'klein', kinds: ['size'] },
      { name: 'Pizza (erfunden)', kinds: ['category'] },
      { name: 'Pizza Weich (erfunden)', kinds: ['item'] },
    ]);
    expect(AgentSpecSchema.shape.menu_names.safeParse(names.map((e) => e.name)).success).toBe(true);
  });
});
