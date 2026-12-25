import { checkMenuItem, quoteOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedAlwaysOpen,
  seedCategory,
  seedCategorySize,
  seedChoice,
  seedChoiceGroup,
  seedDailyPriceOffer,
  seedIngredient,
  seedItem,
  seedMenu,
  seedOfferItem,
  seedOption,
  seedOptionVariantPrice,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import type { CheckMenuItemArgs, MenuItemCheck, OrderQuoteDraft, OrderType } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Artikel pruefen fuer eine KI: nur Artikel, die auf der Karte bestellbar sind; die Groesse wird per Namen
// zugeordnet (normalisiert, gleich oder Praefix, nie geraten); der Preis ist genau der, den die eine Rechnung
// (`quoteOrder`) fuer dieselbe Position nennt, ein Tagespreis eingeschlossen. Als Laufzeitrolle gegen echtes
// PostgreSQL, die Uhr hereingereicht. Gerichtsnamen sind Kartenbegriffe, keine Personendaten.

const TZ = 'Europe/Berlin';
const CUTOFF = '04:00';
const NOW = TUESDAY_NOON_BERLIN;

interface Sized {
  readonly itemId: string;
  readonly small: string;
  readonly large: string;
}

interface Shop {
  readonly tenantId: string;
  readonly margherita: Sized;
  readonly margheritaSpecial: Sized;
  readonly funghi: Sized;
  readonly diavolo: Sized;
  readonly partyTray: {
    readonly itemId: string;
    readonly partySmall: string;
    readonly partyLarge: string;
  };
  readonly lemonade: { readonly itemId: string; readonly variantId: string };
  readonly pasta: {
    readonly itemId: string;
    readonly variantId: string;
    readonly groupId: string;
    readonly penne: string;
    readonly rigatoni: string;
  };
  readonly pastaTwo: {
    readonly itemId: string;
    readonly variantId: string;
    readonly shapeGroup: string;
    readonly sauceGroup: string;
    readonly spaghetti: string;
    readonly cream: string;
  };
  readonly archivedName: string;
  readonly sizelessName: string;
  readonly topped: Topped;
  readonly manyExtras: {
    readonly itemId: string;
    readonly variantId: string;
    readonly salt: string;
    readonly chili: string;
  };
  // Mehr als fuenf Zutaten, eine davon „Zwiebel“ in der Einzahl.
  readonly manyIngredients: {
    readonly itemId: string;
    readonly onion: string;
    readonly hamCubes: string;
    readonly cheeseSauce: string;
  };
  // Je zwei Extras und zwei Zutaten, deren Namen die Suche gleich liest.
  readonly twins: { readonly itemId: string };
  readonly pastaCheese: string;
}

// Ein Gericht mit Extras (Aufpreis je Groesse) und Zutaten (Ausgleich beim Weglassen).
interface Topped extends Sized {
  readonly cheese: string;
  readonly cheeseDouble: string;
  readonly hamRaw: string;
  readonly hamCooked: string;
  readonly truffle: string;
  readonly archivedExtra: string;
  readonly onions: string;
  readonly olives: string;
  readonly pepperRed: string;
  readonly pepperYellow: string;
  readonly archivedIngredient: string;
}

const SMALL = 'klein (26 cm)';
const TWIN_NAME = 'Cola Zwilling (erfunden)';
const WATER = 'Wasser Zwilling';
const LARGE = 'groß (32 cm)';
const DIAVOLO_LARGE = 1100;
const DIAVOLO_DELIVERY_DAY_PRICE = 700;

let migrator: DbClient;
let shop: Shop;

async function seedShop(): Promise<Shop> {
  const tenant = await seedTenant(migrator, { name: 'Pizzeria Artikelprüfung (erfunden)' });
  const t = tenant.id;
  await seedAlwaysOpen(migrator, t);
  const menuId = await seedMenu(migrator, t);
  const pizza = await seedCategory(migrator, t, menuId, { name: 'Pizza', sortOrder: 0 });
  const trays = await seedCategory(migrator, t, menuId, { name: 'Bleche', sortOrder: 1 });
  const drinks = await seedCategory(migrator, t, menuId, { name: 'Getränke', sortOrder: 2 });
  const pasta = await seedCategory(migrator, t, menuId, { name: 'Pasta', sortOrder: 3 });
  await seedCategorySize(migrator, t, pizza, { name: SMALL, sortOrder: 0 });
  const largeSize = await seedCategorySize(migrator, t, pizza, { name: LARGE, sortOrder: 1 });
  await seedCategorySize(migrator, t, trays, { name: 'Party klein', sortOrder: 0 });
  await seedCategorySize(migrator, t, trays, { name: 'Party groß', sortOrder: 1 });

  async function sized(
    name: string,
    small: number,
    large: number,
    available = true,
  ): Promise<Sized> {
    const itemId = await seedItem(migrator, t, pizza, { name, available });
    return {
      itemId,
      small: await seedVariant(migrator, t, itemId, { name: SMALL, priceCents: small }),
      large: await seedVariant(migrator, t, itemId, { name: LARGE, priceCents: large }),
    };
  }

  const margherita = await sized('Pizza Margherita', 750, 950);
  const margheritaSpecial = await sized('Pizza Margherita Spezial', 850, 1050);
  await sized('Pizza Salami', 800, 1000);
  await sized('Pizza Hawaii', 800, 1000);
  await sized('Pizza Quattro Stagioni', 900, 1100);
  const funghi = await sized('Pizza Funghi', 800, 1000, false);
  const diavolo = await sized('Pizza Diavolo', 900, DIAVOLO_LARGE);

  // Tagespreis nur fuer Lieferung und nur fuer die grosse Diavolo.
  const offerId = await seedDailyPriceOffer(migrator, t, {
    name: 'Diavolo-Tag (erfunden)',
    priceCents: DIAVOLO_DELIVERY_DAY_PRICE,
    orderTypes: ['delivery'],
  });
  await seedOfferItem(migrator, t, { offerId, itemId: diavolo.itemId, sizeId: largeSize });

  // Entfernt und ohne Groesse: beide stehen nicht auf der Karte.
  const archivedName = 'Pizza Tonno';
  const archived = await seedItem(migrator, t, pizza, {
    name: archivedName,
    archivedAt: '2026-09-01T00:00:00.000Z',
  });
  await seedVariant(migrator, t, archived, { name: SMALL, priceCents: 800 });
  const sizelessName = 'Pizza Leer';
  await seedItem(migrator, t, pizza, { name: sizelessName });

  const trayId = await seedItem(migrator, t, trays, { name: 'Partyblech' });
  const partySmall = await seedVariant(migrator, t, trayId, {
    name: 'Party klein',
    priceCents: 2500,
  });
  const partyLarge = await seedVariant(migrator, t, trayId, {
    name: 'Party groß',
    priceCents: 3500,
  });

  const lemonadeId = await seedItem(migrator, t, drinks, { name: 'Limonade', taxRate: 'reduced' });
  const lemonadeVariant = await seedVariant(migrator, t, lemonadeId, {
    name: 'Standard',
    priceCents: 250,
  });

  // Zwei Artikel gleichen Namens: ueber den Namen nicht zu unterscheiden.
  for (const priceCents of [300, 350]) {
    const colaId = await seedItem(migrator, t, drinks, { name: TWIN_NAME });
    await seedVariant(migrator, t, colaId, { name: 'Standard', priceCents });
  }
  // Zwei gleichnamige und zwei laengere Namen mit demselben Anfang.
  for (const name of [WATER, WATER, `${WATER} Still`, `${WATER} Sprudel`]) {
    const waterId = await seedItem(migrator, t, drinks, { name });
    await seedVariant(migrator, t, waterId, { name: 'Standard', priceCents: 200 });
  }

  // Der Name beginnt selbst mit einem Artikel.
  const articleId = await seedItem(migrator, t, pasta, { name: 'Die Scharfe' });
  await seedVariant(migrator, t, articleId, { name: 'Standard', priceCents: 950 });

  const pastaId = await seedItem(migrator, t, pasta, { name: 'Pasta nach Wahl' });
  const pastaVariant = await seedVariant(migrator, t, pastaId, {
    name: 'Standard',
    priceCents: 900,
  });
  const groupId = await seedChoiceGroup(migrator, t, pastaId, { name: 'Nudelsorte' });
  const penne = await seedChoice(migrator, t, {
    itemId: pastaId,
    groupId,
    name: 'Penne',
    sortOrder: 0,
  });
  const rigatoni = await seedChoice(migrator, t, {
    itemId: pastaId,
    groupId,
    name: 'Rigatoni',
    sortOrder: 1,
  });

  // Zwei Pflichtgruppen; die Sahnesosse kostet 1,50 € Aufpreis.
  const pastaTwoId = await seedItem(migrator, t, pasta, { name: 'Pasta Doppelwahl' });
  const pastaTwoVariant = await seedVariant(migrator, t, pastaTwoId, {
    name: 'Standard',
    priceCents: 1000,
  });
  const shapeGroup = await seedChoiceGroup(migrator, t, pastaTwoId, {
    name: 'Form',
    sortOrder: 0,
  });
  const sauceGroup = await seedChoiceGroup(migrator, t, pastaTwoId, {
    name: 'Soße',
    sortOrder: 1,
  });
  const spaghetti = await seedChoice(migrator, t, {
    itemId: pastaTwoId,
    groupId: shapeGroup,
    name: 'Spaghetti',
  });
  await seedChoice(migrator, t, {
    itemId: pastaTwoId,
    groupId: sauceGroup,
    name: 'Tomate',
    sortOrder: 0,
  });
  const cream = await seedChoice(migrator, t, {
    itemId: pastaTwoId,
    groupId: sauceGroup,
    name: 'Sahne',
    surchargeCents: 150,
    sortOrder: 1,
  });

  // Extras: Kaese und Schinken mit Aufpreis je Groesse; Trueffeloel nur fuer klein gepreist (Fehlpflege fuer gross).
  const topped = await sized('Pizza Extrawunsch', 800, 1000);
  async function extra(
    name: string,
    sortOrder: number,
    small: number,
    large: number | null,
  ): Promise<string> {
    const optionId = await seedOption(migrator, t, topped.itemId, { name, sortOrder });
    await seedOptionVariantPrice(migrator, t, {
      itemId: topped.itemId,
      optionId,
      variantId: topped.small,
      surchargeCents: small,
    });
    if (large !== null) {
      await seedOptionVariantPrice(migrator, t, {
        itemId: topped.itemId,
        optionId,
        variantId: topped.large,
        surchargeCents: large,
      });
    }
    return optionId;
  }
  const cheese = await extra('extra Käse', 0, 100, 150);
  const cheeseDouble = await extra('extra Käse doppelt', 1, 180, 250);
  const hamRaw = await extra('Schinken roh', 2, 150, 200);
  const hamCooked = await extra('Schinken gekocht', 3, 120, 170);
  const truffle = await extra('Trüffelöl', 4, 300, null);
  const archivedExtra = await seedOption(migrator, t, topped.itemId, {
    name: 'Sardellen',
    archivedAt: '2026-09-01T00:00:00.000Z',
  });
  const ingredient = (name: string, creditCents: number, sortOrder: number): Promise<string> =>
    seedIngredient(migrator, t, topped.itemId, { name, creditCents, sortOrder });
  const onions = await ingredient('Zwiebeln', 50, 0);
  const olives = await ingredient('Oliven', 0, 1);
  const pepperRed = await ingredient('Paprika rot', 30, 2);
  const pepperYellow = await ingredient('Paprika gelb', 30, 3);
  const archivedIngredient = await seedIngredient(migrator, t, topped.itemId, {
    name: 'Mais',
    archivedAt: '2026-09-01T00:00:00.000Z',
  });

  // Mehr Extras, als eine Rueckfrage vorlesen kann, und keine Zutaten.
  const manyId = await seedItem(migrator, t, pizza, { name: 'Pizza Vielextra' });
  const manyVariant = await seedVariant(migrator, t, manyId, { name: SMALL, priceCents: 900 });
  let salt = '';
  let chili = '';
  for (const [index, name] of ['Salz', 'Pfeffer', 'Chili', 'Basilikum', 'Rucola', 'Ei'].entries()) {
    const optionId = await seedOption(migrator, t, manyId, { name, sortOrder: index });
    await seedOptionVariantPrice(migrator, t, {
      itemId: manyId,
      optionId,
      variantId: manyVariant,
      surchargeCents: 50,
    });
    if (name === 'Salz') salt = optionId;
    if (name === 'Chili') chili = optionId;
  }

  const manyIngredientsId = await seedItem(migrator, t, pizza, { name: 'Pizza Vielzutat' });
  const manyIngredientsVariant = await seedVariant(migrator, t, manyIngredientsId, {
    name: SMALL,
    priceCents: 900,
  });
  // Zusammengesetzte Namen: „Schinken“ steckt in „Schinkenwürfel“, ist aber nicht dasselbe.
  const compound: string[] = [];
  for (const name of ['Schinkenwürfel', 'Käsesoße']) {
    const optionId = await seedOption(migrator, t, manyIngredientsId, { name });
    await seedOptionVariantPrice(migrator, t, {
      itemId: manyIngredientsId,
      optionId,
      variantId: manyIngredientsVariant,
      surchargeCents: 90,
    });
    compound.push(optionId);
  }
  let onion = '';
  for (const [index, name] of [
    'Tomate',
    'Mozzarella',
    'Zwiebel',
    'Knoblauch',
    'Oregano',
    'Kapern',
  ].entries()) {
    const id = await seedIngredient(migrator, t, manyIngredientsId, {
      name,
      creditCents: 20,
      sortOrder: index,
    });
    if (name === 'Zwiebel') onion = id;
  }

  const twinsId = await seedItem(migrator, t, pizza, { name: 'Pizza Doppelname' });
  const twinsVariant = await seedVariant(migrator, t, twinsId, { name: SMALL, priceCents: 900 });
  // Die Karte haelt Namen je Gericht ohne Gross- und Kleinschreibung eindeutig; „ß“ und „ss“ fallen erst in der
  // Suche zusammen.
  for (const [sortOrder, extraName, ingredientName] of [
    [0, 'Weißwurst', 'Grieß'],
    [1, 'Weisswurst', 'Griess'],
  ] as const) {
    const optionId = await seedOption(migrator, t, twinsId, { name: extraName, sortOrder });
    await seedOptionVariantPrice(migrator, t, {
      itemId: twinsId,
      optionId,
      variantId: twinsVariant,
      surchargeCents: 30,
    });
    await seedIngredient(migrator, t, twinsId, { name: ingredientName, sortOrder });
  }

  // Pflichtwahl und Extra am selben Gericht.
  const pastaCheese = await seedOption(migrator, t, pastaId, { name: 'Parmesan' });
  await seedOptionVariantPrice(migrator, t, {
    itemId: pastaId,
    optionId: pastaCheese,
    variantId: pastaVariant,
    surchargeCents: 80,
  });

  return {
    tenantId: t,
    topped: {
      ...topped,
      cheese,
      cheeseDouble,
      hamRaw,
      hamCooked,
      truffle,
      archivedExtra,
      onions,
      olives,
      pepperRed,
      pepperYellow,
      archivedIngredient,
    },
    manyExtras: { itemId: manyId, variantId: manyVariant, salt, chili },
    manyIngredients: {
      itemId: manyIngredientsId,
      onion,
      hamCubes: compound[0] ?? '',
      cheeseSauce: compound[1] ?? '',
    },
    twins: { itemId: twinsId },
    pastaCheese,
    pastaTwo: {
      itemId: pastaTwoId,
      variantId: pastaTwoVariant,
      shapeGroup,
      sauceGroup,
      spaghetti,
      cream,
    },
    margherita,
    margheritaSpecial,
    funghi,
    diavolo,
    partyTray: { itemId: trayId, partySmall, partyLarge },
    lemonade: { itemId: lemonadeId, variantId: lemonadeVariant },
    pasta: { itemId: pastaId, variantId: pastaVariant, groupId, penne, rigatoni },
    archivedName,
    sizelessName,
  };
}

// Eine Karte, wie Restaurants sie fuehren: Die Sorte steht in der Kategorie, nicht im Namen des Gerichts; Nummern mit
// und ohne Buchstaben; ein Name in zwei Kategorien.
interface KindShop {
  readonly tenantId: string;
  readonly vesuvio: string;
  readonly rustica: string;
  readonly rusticaSpecial: string;
  readonly rusticaPasta: string;
  readonly calzonePizza: string;
  readonly calzoneOwn: string;
  readonly siciliana: string;
  readonly tiramisu: string;
  readonly aglio: string;
  readonly arrabbiata: string;
}

const LIMO_ARCHIVED = 'Limo Alt';
const LIMO_SIZELESS = 'Limo Leer';

let kindShop: KindShop;

async function seedKindShop(): Promise<KindShop> {
  const t = (await seedTenant(migrator, { name: 'Pizzeria Kategorie (erfunden)' })).id;
  await seedAlwaysOpen(migrator, t);
  const menuId = await seedMenu(migrator, t);
  const category = (name: string, sortOrder: number): Promise<string> =>
    seedCategory(migrator, t, menuId, { name, sortOrder });
  const pizza = await category('Pizza', 0);
  const pasta = await category('Pasta', 1);
  const calzone = await category('Calzone', 2);
  const desserts = await category('Desserts', 3);
  const noodles = await category('Nudelgerichte', 4);
  const drinks = await category('Getränke', 5);

  async function dish(
    categoryId: string,
    name: string,
    more: { readonly itemNumber?: string; readonly available?: boolean } = {},
  ): Promise<string> {
    const itemId = await seedItem(migrator, t, categoryId, { name, ...more });
    await seedVariant(migrator, t, itemId, { name: 'Standard', priceCents: 900 });
    return itemId;
  }

  const vesuvio = await dish(pizza, 'Vesuvio', { itemNumber: '29' });
  const rustica = await dish(pizza, 'Rustica', { itemNumber: '23a' });
  const rusticaSpecial = await dish(pizza, 'Pizza Rustica Spezial', { itemNumber: '23b' });
  await dish(pizza, 'Tonnara', { itemNumber: '200' });
  await dish(pizza, 'Capri', { itemNumber: '1' });
  const calzonePizza = await dish(pizza, 'Calzone');
  const siciliana = await dish(pizza, 'Siciliana', { available: false });
  // Entfernt und ohne Groesse: beide stehen nicht auf der Karte.
  const archived = await seedItem(migrator, t, pizza, {
    name: 'Napoli Alt',
    archivedAt: '2026-09-01T00:00:00.000Z',
  });
  await seedVariant(migrator, t, archived, { name: 'Standard', priceCents: 900 });
  await seedItem(migrator, t, pizza, { name: 'Leerpizza' });

  const rusticaPasta = await dish(pasta, 'Rustica');
  await dish(pasta, 'Carbonara');
  const calzoneOwn = await dish(calzone, 'Calzone');
  await dish(calzone, 'Calzone Spinat');
  const tiramisu = await dish(desserts, 'Tiramisu');
  const aglio = await dish(noodles, 'Aglio Olio');
  const arrabbiata = await dish(noodles, 'Arrabbiata');

  // Mehr als fuenf Namen mit demselben Wortanfang, dazu ein entfernter und einer ohne Groesse.
  for (const name of ['Zitrone', 'Orange', 'Kirsch', 'Apfel', 'Mango', 'Minze']) {
    await dish(drinks, `Limo ${name}`);
  }
  const limoArchived = await seedItem(migrator, t, drinks, {
    name: LIMO_ARCHIVED,
    archivedAt: '2026-09-01T00:00:00.000Z',
  });
  await seedVariant(migrator, t, limoArchived, { name: 'Standard', priceCents: 300 });
  await seedItem(migrator, t, drinks, { name: LIMO_SIZELESS });
  // Zwei Gerichte gleichen Namens in derselben Kategorie.
  await dish(drinks, 'Fanta Zwilling');
  await dish(drinks, 'Fanta Zwilling');

  return {
    tenantId: t,
    vesuvio,
    rustica,
    rusticaSpecial,
    rusticaPasta,
    calzonePizza,
    calzoneOwn,
    siciliana,
    tiramisu,
    aglio,
    arrabbiata,
  };
}

function check(args: CheckMenuItemArgs, tenantId = shop.tenantId): Promise<MenuItemCheck> {
  return withTenant(tenantId, (tx) => checkMenuItem(tx, args, { now: NOW }));
}

// Der Preis eines Stuecks, wie ihn die eine Rechnung fuer genau diese Position nennt.
async function quotedPrice(
  item: {
    readonly itemId: string;
    readonly variantId: string;
    readonly optionIds?: readonly string[];
    readonly removedIds?: readonly string[];
    readonly choiceIds?: readonly string[];
  },
  orderType: OrderType,
): Promise<number> {
  const items = [
    {
      item_id: item.itemId,
      variant_id: item.variantId,
      quantity: 1,
      ...(item.optionIds === undefined ? {} : { option_ids: item.optionIds }),
      ...(item.removedIds === undefined ? {} : { removed_ingredient_ids: item.removedIds }),
      ...(item.choiceIds === undefined ? {} : { choice_ids: item.choiceIds }),
    },
  ] as const;
  const draft: OrderQuoteDraft =
    orderType === 'delivery' ? { order_type: 'delivery', items } : { order_type: orderType, items };
  const quote = await withTenant(shop.tenantId, (tx) => quoteOrder(tx, draft, TZ, NOW, CUTOFF));
  if (!quote.goods.ok) throw new Error('quotedPrice: position rejected');
  const [line] = quote.goods.lines;
  if (line === undefined) throw new Error('quotedPrice: no line');
  return line.line_total_cents;
}

beforeAll(async () => {
  migrator = await connectMigrator();
  shop = await seedShop();
  kindShop = await seedKindShop();
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('checkMenuItem: found', () => {
  it('finds Pizza Margherita in size „groß" with the price from the server', async () => {
    const result = await check({ query: 'Pizza Margherita', size: 'groß' });
    expect(result).toEqual({
      outcome: 'found',
      next_step: 'proceed',
      item_id: shop.margherita.itemId,
      variant_id: shop.margherita.large,
      item_name: 'Pizza Margherita',
      variant_name: LARGE,
      price_cents: await quotedPrice(
        { itemId: shop.margherita.itemId, variantId: shop.margherita.large },
        'pickup',
      ),
      option_ids: [],
      option_names: [],
      removed_ingredient_ids: [],
      removed_names: [],
    });
  });

  it('matches the size by normalised name, equal or as prefix', async () => {
    for (const [size, variant] of [
      ['GROSS', shop.margherita.large],
      ['groß (32 cm)', shop.margherita.large],
      ['  Groß ', shop.margherita.large],
      ['klein', shop.margherita.small],
      ['KLEIN (26 CM)', shop.margherita.small],
      ['zweiunddreißig Zentimeter', shop.margherita.large],
      ['sechsundzwanzig', shop.margherita.small],
    ] as const) {
      const result = await check({ query: 'Pizza Margherita', size });
      expect(result.outcome, size).toBe('found');
      if (result.outcome === 'found') expect(result.variant_id, size).toBe(variant);
    }
  });

  it('prefers the item whose whole name equals the query over longer names', async () => {
    const result = await check({ query: 'pizza margherita', size: 'klein' });
    expect(result.outcome).toBe('found');
    if (result.outcome === 'found') expect(result.item_id).toBe(shop.margherita.itemId);
  });

  it('finds an item without sizes without asking for one', async () => {
    const result = await check({ query: 'Limonade' });
    expect(result).toMatchObject({
      outcome: 'found',
      next_step: 'proceed',
      item_id: shop.lemonade.itemId,
      variant_id: shop.lemonade.variantId,
      price_cents: await quotedPrice(
        { itemId: shop.lemonade.itemId, variantId: shop.lemonade.variantId },
        'pickup',
      ),
    });
  });

  it('names exactly the price of the one quote, a daily price for the order type included', async () => {
    const large = { itemId: shop.diavolo.itemId, variantId: shop.diavolo.large };
    const delivery = await check({ query: 'Pizza Diavolo', size: 'groß', order_type: 'delivery' });
    const pickup = await check({ query: 'Pizza Diavolo', size: 'groß', order_type: 'pickup' });

    expect(delivery).toMatchObject({ outcome: 'found', price_cents: DIAVOLO_DELIVERY_DAY_PRICE });
    expect(pickup).toMatchObject({ outcome: 'found', price_cents: DIAVOLO_LARGE });
    expect(delivery).toMatchObject({ price_cents: await quotedPrice(large, 'delivery') });
    expect(pickup).toMatchObject({ price_cents: await quotedPrice(large, 'pickup') });
  });
  it('prices for delivery when no order type is given', async () => {
    const withoutType = await check({ query: 'Pizza Diavolo', size: 'groß' });
    expect(withoutType).toMatchObject({
      outcome: 'found',
      price_cents: DIAVOLO_DELIVERY_DAY_PRICE,
    });
    expect(withoutType).toEqual(
      await check({ query: 'Pizza Diavolo', size: 'groß', order_type: 'delivery' }),
    );
  });
});

describe('checkMenuItem: size', () => {
  it('asks for the size when none is given and the item has several', async () => {
    expect(await check({ query: 'Pizza Margherita' })).toEqual({
      outcome: 'size_unknown',
      next_step: 'ask_size',
      item_id: shop.margherita.itemId,
      item_name: 'Pizza Margherita',
      sizes: [
        { variant_id: shop.margherita.small, name: SMALL },
        { variant_id: shop.margherita.large, name: LARGE },
      ],
    });
  });

  it('asks for the size by ID when the given size is not on the item, then takes the ID', async () => {
    const result = await check({ query: 'Pizza Margherita', size: 'mittel' });
    expect(result).toMatchObject({ outcome: 'size_unknown', next_step: 'ask_size' });
    if (result.outcome !== 'size_unknown') return;
    const large = result.sizes.find((s) => s.name === LARGE);
    if (large === undefined) throw new Error('size missing from the question');
    expect(await check({ item_id: result.item_id, variant_id: large.variant_id })).toMatchObject({
      outcome: 'found',
      item_id: shop.margherita.itemId,
      variant_id: shop.margherita.large,
      price_cents: 950,
    });
  });

  it('hands over to a person for a size ID that is not on the item, never guessing', async () => {
    expect(
      await check({ item_id: shop.margherita.itemId, variant_id: shop.partyTray.partyLarge }),
    ).toEqual({ outcome: 'part_not_on_item', next_step: 'hand_to_human' });
  });

  it('never guesses when the size is the prefix of two sizes', async () => {
    const result = await check({ query: 'Partyblech', size: 'Party' });
    expect(result).toEqual({
      outcome: 'size_unknown',
      next_step: 'ask_size',
      item_id: shop.partyTray.itemId,
      item_name: 'Partyblech',
      sizes: [
        { variant_id: shop.partyTray.partySmall, name: 'Party klein' },
        { variant_id: shop.partyTray.partyLarge, name: 'Party groß' },
      ],
    });
    expect(
      await check({ query: 'Partyblech', variant_id: shop.partyTray.partyLarge }),
    ).toMatchObject({ outcome: 'found', variant_id: shop.partyTray.partyLarge, price_cents: 3500 });
  });

  it('takes the size whose name carries the spoken word „die große“', async () => {
    expect(await check({ query: 'Partyblech', size: 'die große' })).toMatchObject({
      outcome: 'found',
      variant_id: shop.partyTray.partyLarge,
      price_cents: 3500,
    });
    expect(await check({ query: 'Pizza Margherita', size: 'die große' })).toMatchObject({
      outcome: 'found',
      variant_id: shop.margherita.large,
      variant_name: LARGE,
    });
  });
});

describe('checkMenuItem: size word on sizes named only by their measure', () => {
  let tenantId: string;
  let flatbread: Sized;
  let tray: { readonly small: string; readonly medium: string; readonly large: string };

  beforeAll(async () => {
    const tenant = await seedTenant(migrator, { name: 'Fladenbäckerei Maßprobe (erfunden)' });
    tenantId = tenant.id;
    await seedAlwaysOpen(migrator, tenantId);
    const menuId = await seedMenu(migrator, tenantId);
    const category = await seedCategory(migrator, tenantId, menuId, { name: 'Fladen' });
    const itemId = await seedItem(migrator, tenantId, category, { name: 'Fladen Probe' });
    flatbread = {
      itemId,
      small: await seedVariant(migrator, tenantId, itemId, {
        name: '26 cm',
        priceCents: 700,
        sortOrder: 0,
      }),
      large: await seedVariant(migrator, tenantId, itemId, {
        name: '32 cm',
        priceCents: 900,
        sortOrder: 1,
      }),
    };
    const trayId = await seedItem(migrator, tenantId, category, { name: 'Blech Probe' });
    tray = {
      large: await seedVariant(migrator, tenantId, trayId, {
        name: '40 cm',
        priceCents: 1500,
        sortOrder: 0,
      }),
      small: await seedVariant(migrator, tenantId, trayId, {
        name: '26 cm',
        priceCents: 900,
        sortOrder: 1,
      }),
      medium: await seedVariant(migrator, tenantId, trayId, {
        name: '32 cm',
        priceCents: 1200,
        sortOrder: 2,
      }),
    };
  });

  it('takes the middle of three measures for „die mittlere“', async () => {
    expect(await check({ query: 'Blech Probe', size: 'die mittlere' }, tenantId)).toMatchObject({
      outcome: 'found',
      variant_id: tray.medium,
      variant_name: '32 cm',
      price_cents: 1200,
    });
  });

  it('asks for the size for „zu groß“ instead of taking the large one', async () => {
    for (const args of [
      { query: 'Blech Probe', size: 'zu groß' },
      { query: 'Fladen Probe', size: 'zu groß' },
    ]) {
      expect(await check(args, tenantId), args.query).toMatchObject({
        outcome: 'size_unknown',
        next_step: 'ask_size',
      });
    }
  });

  it('takes the larger of two measures for „die große“ and the smaller for „eine kleine“', async () => {
    expect(await check({ query: 'Fladen Probe', size: 'die große' }, tenantId)).toMatchObject({
      outcome: 'found',
      item_id: flatbread.itemId,
      variant_id: flatbread.large,
      variant_name: '32 cm',
      price_cents: 900,
    });
    expect(await check({ query: 'Fladen Probe', size: 'eine kleine' }, tenantId)).toMatchObject({
      outcome: 'found',
      variant_id: flatbread.small,
    });
  });

  it('asks for the size for „mittel“ when there are only two', async () => {
    expect(await check({ query: 'Fladen Probe', size: 'mittel' }, tenantId)).toMatchObject({
      outcome: 'size_unknown',
      next_step: 'ask_size',
    });
  });
});

describe('checkMenuItem: several, none, not available', () => {
  it('lists the candidates when the query fits several items', async () => {
    const result = await check({ query: 'Margherita', size: 'groß' });
    expect(result.outcome).toBe('ambiguous');
    if (result.outcome !== 'ambiguous') return;
    expect(result.next_step).toBe('ask_which_item');
    expect(new Set(result.candidates)).toEqual(
      new Set([
        { item_id: shop.margherita.itemId, name: 'Pizza Margherita' },
        { item_id: shop.margheritaSpecial.itemId, name: 'Pizza Margherita Spezial' },
      ]),
    );
  });

  it('takes the item by its ID after the question', async () => {
    const result = await check({ query: 'Margherita', size: 'groß' });
    if (result.outcome !== 'ambiguous') throw new Error('expected a question');
    const special = result.candidates.find((c) => c.name === 'Pizza Margherita Spezial');
    if (special === undefined) throw new Error('candidate missing');
    expect(await check({ item_id: special.item_id, size: 'groß' })).toMatchObject({
      outcome: 'found',
      item_id: shop.margheritaSpecial.itemId,
      variant_id: shop.margheritaSpecial.large,
      price_cents: 1050,
    });
  });

  it('finds no item by an unknown ID', async () => {
    const archived = await check({ query: 'Pizza Tonno' });
    expect(archived).toEqual({ outcome: 'not_found', next_step: 'offer_alternative' });
    expect(await check({ item_id: '00000000-0000-4000-8000-000000000000' })).toEqual({
      outcome: 'not_found',
      next_step: 'offer_alternative',
    });
  });

  // Nur die Sorte bei mehr als fuenf Gerichten: eine offene Frage statt fuenf zufaelliger Namen.
  it('lists at most five candidates, all of them on the menu', async () => {
    expect(await check({ query: 'Pizza' })).toEqual({
      outcome: 'kind_only',
      next_step: 'ask_which_item',
    });
    const result = await check({ query: 'Limo' }, kindShop.tenantId);
    expect(result.outcome).toBe('ambiguous');
    if (result.outcome !== 'ambiguous') return;
    expect(result.candidates).toHaveLength(5);
    const names = result.candidates.map((c) => c.name);
    for (const name of names) expect(name).toMatch(/^Limo /);
    expect(names).not.toContain(LIMO_ARCHIVED);
    expect(names).not.toContain(LIMO_SIZELESS);
  });

  it('finds nothing for an unknown dish', async () => {
    expect(await check({ query: 'Döner Teller' })).toEqual({
      outcome: 'not_found',
      next_step: 'offer_alternative',
    });
  });

  it('finds nothing for an item that is not orderable: removed or without a size', async () => {
    for (const query of [shop.archivedName, shop.sizelessName]) {
      expect(await check({ query }), query).toEqual({
        outcome: 'not_found',
        next_step: 'offer_alternative',
      });
    }
  });

  it('says that an item switched off is not available', async () => {
    expect(await check({ query: 'Pizza Funghi', size: 'groß' })).toEqual({
      outcome: 'unavailable',
      next_step: 'offer_alternative',
      item_id: shop.funghi.itemId,
      item_name: 'Pizza Funghi',
    });
  });
});

describe('checkMenuItem: an article before the name', () => {
  it.each([
    ['die Margherita', 'Margherita'],
    ['Eine  Margherita', 'Margherita'],
    ['einmal die Pizza Margherita', 'Pizza Margherita'],
    ['den Pizza', 'Pizza'],
    ['das Wasser Zwilling', WATER],
  ])('„%s“ answers like „%s“', async (spoken, name) => {
    const plain = await check({ query: name, size: 'groß' });
    expect(plain.outcome).not.toBe('not_found');
    expect(await check({ query: spoken, size: 'groß' })).toEqual(plain);
  });

  it('finds a dish whose own name starts with an article, with and without another one', async () => {
    for (const query of ['die Scharfe', 'Scharfe', 'einmal die Scharfe']) {
      expect(await check({ query })).toMatchObject({
        outcome: 'found',
        item_name: 'Die Scharfe',
      });
    }
  });

  it.each(['eine', 'einmal den', 'die Döner Teller'])('finds nothing for „%s“', async (query) => {
    expect(await check({ query })).toEqual({
      outcome: 'not_found',
      next_step: 'offer_alternative',
    });
  });
});

describe('checkMenuItem: items of the same name', () => {
  it('hands over to a person instead of offering names that cannot be told apart', async () => {
    for (const query of [TWIN_NAME, 'Cola Zwil']) {
      expect(await check({ query }), query).toEqual({
        outcome: 'indistinguishable',
        next_step: 'hand_to_human',
      });
    }
  });
});

describe('checkMenuItem: a name that fits several items exactly', () => {
  it('hands over to a person instead of offering the other names again', async () => {
    const prefix = await check({ query: 'Wasser Zwil' });
    expect(prefix).toMatchObject({ outcome: 'ambiguous', next_step: 'ask_which_item' });
    expect(await check({ query: WATER })).toEqual({
      outcome: 'indistinguishable',
      next_step: 'hand_to_human',
    });
  });
});

describe('checkMenuItem: answering a choice by ID', () => {
  it('asks only for the groups still open, then names the price with the choices', async () => {
    const two = shop.pastaTwo;
    const first = await check({ query: 'Pasta Doppelwahl' });
    expect(first).toMatchObject({ outcome: 'choice_needed', next_step: 'ask_choice' });
    if (first.outcome !== 'choice_needed') return;
    expect(first.groups.map((g) => g.group_id)).toEqual([two.shapeGroup, two.sauceGroup]);

    const second = await check({ item_id: first.item_id, choice_ids: [two.spaghetti] });
    expect(second).toMatchObject({ outcome: 'choice_needed', next_step: 'ask_choice' });
    if (second.outcome !== 'choice_needed') return;
    expect(second.groups.map((g) => g.group_id)).toEqual([two.sauceGroup]);

    expect(
      await check({ item_id: first.item_id, choice_ids: [two.spaghetti, two.cream] }),
    ).toMatchObject({
      outcome: 'found',
      item_id: two.itemId,
      variant_id: two.variantId,
      price_cents: 1150,
    });
  });

  it('hands over to a person for a choice ID of another item', async () => {
    expect(await check({ item_id: shop.pastaTwo.itemId, choice_ids: [shop.pasta.penne] })).toEqual({
      outcome: 'part_not_on_item',
      next_step: 'hand_to_human',
    });
  });
});

describe('checkMenuItem: choice', () => {
  it('asks for the choice of a required group instead of naming a price', async () => {
    expect(await check({ query: 'Pasta nach Wahl' })).toEqual({
      outcome: 'choice_needed',
      next_step: 'ask_choice',
      item_id: shop.pasta.itemId,
      variant_id: shop.pasta.variantId,
      item_name: 'Pasta nach Wahl',
      groups: [
        {
          group_id: shop.pasta.groupId,
          name: 'Nudelsorte',
          choices: [
            { choice_id: shop.pasta.penne, name: 'Penne' },
            { choice_id: shop.pasta.rigatoni, name: 'Rigatoni' },
          ],
        },
      ],
    });
  });
});

describe('checkMenuItem: extras and removed ingredients', () => {
  it('takes an extra and a removed ingredient by name and names the price of the one quote', async () => {
    const top = shop.topped;
    const result = await check({
      query: 'Pizza Extrawunsch',
      size: 'groß',
      extras: ['Käse'],
      without: ['Zwiebeln'],
    });
    expect(result).toEqual({
      outcome: 'found',
      next_step: 'proceed',
      item_id: top.itemId,
      variant_id: top.large,
      item_name: 'Pizza Extrawunsch',
      variant_name: LARGE,
      price_cents: 1100,
      option_ids: [top.cheese],
      option_names: ['extra Käse'],
      removed_ingredient_ids: [top.onions],
      removed_names: ['Zwiebeln'],
    });
    expect(result).toMatchObject({
      price_cents: await quotedPrice(
        {
          itemId: top.itemId,
          variantId: top.large,
          optionIds: [top.cheese],
          removedIds: [top.onions],
        },
        'delivery',
      ),
    });
  });

  it('prices the extra for the chosen size', async () => {
    expect(
      await check({ query: 'Pizza Extrawunsch', size: 'klein', extras: ['Käse'] }),
    ).toMatchObject({ outcome: 'found', variant_id: shop.topped.small, price_cents: 900 });
  });

  it('matches the spoken words with or without „extra“ and „ohne“, equal before prefix', async () => {
    const top = shop.topped;
    for (const [extras, without] of [
      [['extra Käse'], ['ohne Zwiebeln']],
      [['EXTRA KÄSE'], ['zwiebeln']],
    ] as const) {
      const result = await check({ item_id: top.itemId, variant_id: top.large, extras, without });
      expect(result, extras[0]).toMatchObject({
        outcome: 'found',
        option_ids: [top.cheese],
        removed_ingredient_ids: [top.onions],
      });
    }
    // Ein abgebrochener Wortanfang ordnet nicht still zu, sondern fragt mit Ja oder Nein nach.
    expect(
      await check({
        item_id: top.itemId,
        variant_id: top.large,
        extras: ['Käse'],
        without: ['Zwieb'],
      }),
    ).toMatchObject({
      outcome: 'without_unknown',
      option_ids: [top.cheese],
      candidates: [{ ingredient_id: top.onions, name: 'Zwiebeln' }],
    });
  });

  it('joins names and IDs, a part given twice counts once, in the order of the menu', async () => {
    const top = shop.topped;
    expect(
      await check({
        item_id: top.itemId,
        variant_id: top.large,
        extras: ['Schinken roh', 'Käse'],
        option_ids: [top.cheese, top.hamRaw],
        removed_ingredient_ids: [top.olives],
        without: ['Oliven', 'Zwiebeln'],
      }),
    ).toMatchObject({
      outcome: 'found',
      option_ids: [top.cheese, top.hamRaw],
      option_names: ['extra Käse', 'Schinken roh'],
      removed_ingredient_ids: [top.onions, top.olives],
      removed_names: ['Zwiebeln', 'Oliven'],
      price_cents: 1000 + 150 + 200 - 50,
    });
  });

  it('asks which extra when the name fits several, then takes the answer by ID', async () => {
    const top = shop.topped;
    const question = await check({
      query: 'Pizza Extrawunsch',
      size: 'groß',
      extras: ['Käse', 'Schinken'],
    });
    expect(question).toEqual({
      outcome: 'extra_unknown',
      next_step: 'ask_extra',
      item_id: top.itemId,
      variant_id: top.large,
      item_name: 'Pizza Extrawunsch',
      spoken_index: 1,
      choice_ids: [],
      option_ids: [top.cheese],
      removed_ingredient_ids: [],
      candidates: [
        { option_id: top.hamRaw, name: 'Schinken roh' },
        { option_id: top.hamCooked, name: 'Schinken gekocht' },
      ],
    });
    expect(
      await check({
        item_id: top.itemId,
        variant_id: top.large,
        option_ids: [top.cheese, top.hamCooked],
      }),
    ).toMatchObject({ outcome: 'found', option_ids: [top.cheese, top.hamCooked] });
    // Nennt die KI den unklaren Namen noch einmal, fragt die Pruefung nach dem, was davon noch nicht gewaehlt ist: Eine
    // Kennung beantwortet nur die Liste, die gezeigt wird, und die zeigt nie schon Gewaehltes.
    expect(
      await check({
        item_id: top.itemId,
        variant_id: top.large,
        extras: ['Käse', 'Schinken'],
        option_ids: [top.hamCooked],
      }),
    ).toMatchObject({
      outcome: 'extra_unknown',
      spoken_index: 1,
      option_ids: [top.cheese, top.hamCooked],
      candidates: [{ option_id: top.hamRaw, name: 'Schinken roh' }],
    });
  });

  it('offers all extras of the dish when none fits the name and there are at most five', async () => {
    const top = shop.topped;
    expect(
      await check({ item_id: top.itemId, variant_id: top.small, extras: ['Ananas'] }),
    ).toMatchObject({
      outcome: 'extra_unknown',
      next_step: 'ask_extra',
      candidates: [
        { option_id: top.cheese, name: 'extra Käse' },
        { option_id: top.cheeseDouble, name: 'extra Käse doppelt' },
        { option_id: top.hamRaw, name: 'Schinken roh' },
        { option_id: top.hamCooked, name: 'Schinken gekocht' },
        { option_id: top.truffle, name: 'Trüffelöl' },
      ],
    });
  });

  it('says the dish does not have it when none fits and there are more than five extras or none', async () => {
    const many = shop.manyExtras;
    expect(await check({ query: 'Pizza Vielextra', extras: ['Ananas'] })).toEqual({
      outcome: 'part_not_offered',
      next_step: 'offer_alternative',
      part: 'extra',
      item_id: many.itemId,
      item_name: 'Pizza Vielextra',
      spoken_index: 0,
      choice_ids: [],
      option_ids: [],
      removed_ingredient_ids: [],
    });
    expect(await check({ query: 'Pizza Vielextra', extras: ['Salz'] })).toMatchObject({
      outcome: 'found',
      option_ids: [many.salt],
      price_cents: 950,
    });
    expect(await check({ query: 'Limonade', extras: ['Eis'] })).toMatchObject({
      outcome: 'part_not_offered',
      part: 'extra',
    });
  });

  it('asks which ingredient when the name fits several, and only for ingredients kept on the menu', async () => {
    const top = shop.topped;
    expect(
      await check({ item_id: top.itemId, variant_id: top.large, without: ['Paprika'] }),
    ).toEqual({
      outcome: 'without_unknown',
      next_step: 'ask_extra',
      item_id: top.itemId,
      variant_id: top.large,
      item_name: 'Pizza Extrawunsch',
      spoken_index: 0,
      choice_ids: [],
      option_ids: [],
      removed_ingredient_ids: [],
      candidates: [
        { ingredient_id: top.pepperRed, name: 'Paprika rot' },
        { ingredient_id: top.pepperYellow, name: 'Paprika gelb' },
      ],
    });
    expect(await check({ query: 'Pizza Vielextra', without: ['Zwiebeln'] })).toEqual({
      outcome: 'part_not_offered',
      next_step: 'offer_alternative',
      part: 'without',
      item_id: shop.manyExtras.itemId,
      item_name: 'Pizza Vielextra',
      spoken_index: 0,
      choice_ids: [],
      option_ids: [],
      removed_ingredient_ids: [],
    });
  });

  // Ohne Treffer nennt die Antwort nie die Zutaten des Gerichts: „ohne Nüsse“ beantwortet mit „ich kann Tomaten oder Käse
  // weglassen“ klänge wie eine Auskunft zu Allergenen.
  it('never lists the ingredients when no ingredient fits the name, also for an archived one', async () => {
    const top = shop.topped;
    for (const name of ['Nüsse', 'Mais']) {
      expect(
        await check({ item_id: top.itemId, variant_id: top.large, without: [name] }),
        name,
      ).toEqual({
        outcome: 'part_not_offered',
        next_step: 'offer_alternative',
        part: 'without',
        item_id: top.itemId,
        item_name: 'Pizza Extrawunsch',
        spoken_index: 0,
        choice_ids: [],
        option_ids: [],
        removed_ingredient_ids: [],
      });
    }
  });

  // Ein Name ohne Treffer gilt nie durch eine Kennung als beantwortet: Sonst fiele „Ananas“ still weg, sobald irgendein
  // Extra mitkommt. Wiederholt die KI den Namen, schrumpft die Rueckfrage um das schon Gewaehlte, bis nichts bleibt.
  it('never answers a name without a match by an ID, and asks a shorter question each time', async () => {
    const top = shop.topped;
    const base = { item_id: top.itemId, variant_id: top.small, extras: ['Ananas'] } as const;
    const all = [top.cheese, top.cheeseDouble, top.hamRaw, top.hamCooked, top.truffle];
    const first = await check(base);
    expect(first).toMatchObject({ outcome: 'extra_unknown' });
    let chosen: string[] = [];
    for (const id of all) {
      chosen = [...chosen, id];
      const again = await check({ ...base, option_ids: chosen });
      expect(again.outcome).not.toBe('found');
      if (chosen.length < all.length) {
        expect(again).toMatchObject({ outcome: 'extra_unknown', option_ids: chosen });
        if (again.outcome !== 'extra_unknown') return;
        expect(again.candidates.map((c) => c.option_id)).toEqual(
          all.filter((x) => !chosen.includes(x)),
        );
      } else {
        expect(again).toMatchObject({ outcome: 'part_not_offered', part: 'extra' });
      }
    }
  });

  it('says which spoken name it means and what is chosen already when a part is not offered', async () => {
    const top = shop.topped;
    expect(
      await check({
        item_id: top.itemId,
        variant_id: top.large,
        extras: ['Käse'],
        option_ids: [top.hamRaw],
        without: ['Zwiebeln', 'Nüsse'],
      }),
    ).toEqual({
      outcome: 'part_not_offered',
      next_step: 'offer_alternative',
      part: 'without',
      item_id: top.itemId,
      item_name: 'Pizza Extrawunsch',
      spoken_index: 1,
      choice_ids: [],
      option_ids: [top.cheese, top.hamRaw],
      removed_ingredient_ids: [top.onions],
    });
  });

  it('answers a name only by an ID from its own question, not from another one', async () => {
    const top = shop.topped;
    // „Schinken“ fragt nach roh oder gekocht; eine Kaese-Kennung aus einer anderen Rueckfrage beantwortet das nicht.
    expect(
      await check({
        item_id: top.itemId,
        variant_id: top.large,
        extras: ['Schinken'],
        option_ids: [top.cheeseDouble],
      }),
    ).toMatchObject({
      outcome: 'extra_unknown',
      option_ids: [top.cheeseDouble],
      candidates: [
        { option_id: top.hamRaw, name: 'Schinken roh' },
        { option_id: top.hamCooked, name: 'Schinken gekocht' },
      ],
    });
    const first = await check({
      item_id: top.itemId,
      variant_id: top.large,
      extras: ['Schinken roh', 'Schinken'],
    });
    expect(first).toMatchObject({
      outcome: 'extra_unknown',
      option_ids: [top.hamRaw],
      candidates: [{ option_id: top.hamCooked, name: 'Schinken gekocht' }],
    });
    // Die Kennung von „Schinken roh“ beantwortet die Frage nach „Schinken“ nicht: Gezeigt war nur „gekocht“.
    expect(
      await check({
        item_id: top.itemId,
        variant_id: top.large,
        extras: ['Schinken'],
        option_ids: [top.hamRaw],
      }),
    ).toMatchObject({
      outcome: 'extra_unknown',
      option_ids: [top.hamRaw],
      candidates: [{ option_id: top.hamCooked, name: 'Schinken gekocht' }],
    });
  });

  it('asks only with candidates not chosen already, and not at all when none is left', async () => {
    const top = shop.topped;
    expect(
      await check({
        item_id: top.itemId,
        variant_id: top.large,
        extras: ['Schinken roh', 'Schinken'],
      }),
    ).toMatchObject({
      outcome: 'extra_unknown',
      option_ids: [top.hamRaw],
      candidates: [{ option_id: top.hamCooked, name: 'Schinken gekocht' }],
    });
    expect(
      await check({
        item_id: top.itemId,
        variant_id: top.large,
        extras: ['Schinken', 'Schinken roh', 'Schinken gekocht'],
      }),
    ).toMatchObject({ outcome: 'found', option_ids: [top.hamRaw, top.hamCooked] });
  });

  it('hands over to a person when several extras or ingredients share the name', async () => {
    const twins = shop.twins.itemId;
    expect(await check({ item_id: twins, extras: ['Weißwurst'] })).toEqual({
      outcome: 'part_indistinguishable',
      next_step: 'hand_to_human',
      part: 'extra',
      spoken_index: 0,
    });
    expect(await check({ item_id: twins, without: ['Griess'] })).toEqual({
      outcome: 'part_indistinguishable',
      next_step: 'hand_to_human',
      part: 'without',
      spoken_index: 0,
    });
  });

  it('cuts filler words, matches singular and plural both ways, but never below three letters', async () => {
    const many = shop.manyIngredients;
    for (const without of ['keine Zwiebeln', 'ohne Zwiebel', 'Zwiebeln', 'keinen Zwiebel']) {
      expect(await check({ item_id: many.itemId, without: [without] }), without).toMatchObject({
        outcome: 'found',
        removed_ingredient_ids: [many.onion],
      });
    }
    expect(
      await check({ item_id: shop.manyExtras.itemId, extras: ['mit Chili', 'extra Salz'] }),
    ).toMatchObject({
      outcome: 'found',
      option_ids: [shop.manyExtras.salt, shop.manyExtras.chili],
    });
    // Ein einzelner Buchstabe ordnet nie still zu: ohne Treffer fragt die Pruefung nach oder sagt, dass sie nichts findet.
    expect(await check({ item_id: many.itemId, without: ['k'] })).toMatchObject({
      outcome: 'part_not_offered',
      part: 'without',
    });
    const top = shop.topped;
    expect(
      await check({ item_id: top.itemId, variant_id: top.small, extras: ['k'] }),
    ).toMatchObject({ outcome: 'extra_unknown' });
  });

  // Mengenwoerter tragen Bedeutung: „doppelt Käse“ ist nicht still „extra Käse“.
  it('keeps words of amount, so that „doppelt Käse“ is never silently the single cheese', async () => {
    const top = shop.topped;
    for (const extra of ['doppelt Käse', 'mehr Käse', 'viel Käse', 'noch Käse']) {
      const result = await check({ item_id: top.itemId, variant_id: top.small, extras: [extra] });
      expect(result.outcome, extra).not.toBe('found');
    }
  });

  // Ein Extra gibt es je Gericht einmal. „Doppelt Schinken“ fragt nach dem einen, statt alle Extras aufzuzählen.
  it('asks for the extra once when the guest wants more of it', async () => {
    const top = shop.topped;
    const base = { item_id: top.itemId, variant_id: top.small } as const;
    for (const extra of ['doppelt Trüffelöl', 'Trüffelöl doppelt', 'zwei mal extra Trüffelöl']) {
      expect(await check({ ...base, extras: [extra] }), extra).toMatchObject({
        outcome: 'extra_unknown',
        next_step: 'ask_extra',
        once_only: true,
        candidates: [{ option_id: top.truffle, name: 'Trüffelöl' }],
      });
    }
  });

  // Hat der Gast das Extra schon und will mehr davon, bleibt es bei einem; das Ergebnis sagt es, damit er nicht denkt, es
  // komme doppelt.
  it('says that it stays at one when the extra is already chosen or named twice', async () => {
    const top = shop.topped;
    const base = { item_id: top.itemId, variant_id: top.small } as const;
    for (const wish of [
      { extras: ['doppelt Trüffelöl'], option_ids: [top.truffle] },
      { extras: ['Trüffelöl', 'doppelt Trüffelöl'] },
      { extras: ['Trüffelöl', 'extra Trüffelöl'] },
    ]) {
      expect(await check({ ...base, ...wish }), JSON.stringify(wish.extras)).toMatchObject({
        outcome: 'found',
        option_ids: [top.truffle],
        once_only: true,
      });
    }
    for (const wish of [
      { extras: ['Trüffelöl'], option_ids: [top.truffle] },
      { option_ids: [top.truffle] },
      { without: ['Zwiebeln', 'keine Zwiebeln'] },
      { extras: ['doppelt Käse'], option_ids: [top.cheeseDouble] },
    ]) {
      const answer = await check({ ...base, ...wish });
      expect(answer.outcome, JSON.stringify(wish)).toBe('found');
      expect(answer, JSON.stringify(wish)).not.toHaveProperty('once_only');
    }
  });

  it('asks for the doubled extra when the menu has one, in whatever words the guest wants more', async () => {
    const top = shop.topped;
    for (const extra of ['doppelt Käse', 'zweimal Käse', 'mehr Käse', 'zwei mal extra Käse']) {
      const answer = await check({ item_id: top.itemId, variant_id: top.small, extras: [extra] });
      expect(answer, extra).toMatchObject({
        outcome: 'extra_unknown',
        candidates: [{ option_id: top.cheeseDouble, name: 'extra Käse doppelt' }],
      });
      expect(answer, extra).not.toHaveProperty('once_only');
    }
  });

  // „Und noch Trüffelöl“ heißt meist „auch noch“. Nur wer es schon hat, will damit mehr davon.
  it('takes „noch“ for more of it only when the extra is already chosen', async () => {
    const top = shop.topped;
    const base = { item_id: top.itemId, variant_id: top.small, extras: ['noch Trüffelöl'] };
    const added = await check(base);
    expect(added).toMatchObject({
      outcome: 'extra_unknown',
      candidates: [{ option_id: top.truffle, name: 'Trüffelöl' }],
    });
    expect(added).not.toHaveProperty('once_only');
    expect(await check({ ...base, option_ids: [top.truffle] })).toMatchObject({
      outcome: 'found',
      option_ids: [top.truffle],
      once_only: true,
    });
  });

  it('knows no amount of something the dish does not have, nor of an ingredient to leave out', async () => {
    const top = shop.topped;
    const base = { item_id: top.itemId, variant_id: top.small } as const;
    const unknown = await check({ ...base, extras: ['doppelt Ananas'] });
    expect(unknown).toMatchObject({ outcome: 'extra_unknown' });
    expect(unknown).not.toHaveProperty('once_only');
    expect(await check({ ...base, without: ['doppelt Zwiebeln'] })).toMatchObject({
      outcome: 'part_not_offered',
    });
  });

  // Ein Wortanfang innerhalb eines zusammengesetzten Worts ordnet nie still zu, sondern fragt mit Ja oder Nein nach.
  it('asks yes or no when the name only starts a compound word of the menu', async () => {
    const many = shop.manyIngredients;
    for (const [extra, id, name] of [
      ['Schinken', many.hamCubes, 'Schinkenwürfel'],
      ['Käse', many.cheeseSauce, 'Käsesoße'],
    ] as const) {
      expect(await check({ item_id: many.itemId, extras: [extra] }), extra).toMatchObject({
        outcome: 'extra_unknown',
        candidates: [{ option_id: id, name }],
      });
    }
    expect(await check({ item_id: many.itemId, without: ['Knob'] })).toMatchObject({
      outcome: 'without_unknown',
      candidates: [{ name: 'Knoblauch' }],
    });
    // An der Wortgrenze oder mit Endung bleibt es ein Treffer.
    expect(await check({ item_id: many.itemId, extras: ['Schinkenwürfeln'] })).toMatchObject({
      outcome: 'found',
      option_ids: [many.hamCubes],
    });
  });

  // Der umgekehrte Praefix deckt nur Endungen ab: „Käsesoße“ ist kein Käse, „Maiskolben“ kein Mais.
  it('matches a longer spoken name only when the rest is an ending', async () => {
    const many = shop.manyIngredients;
    for (const without of ['Zwiebeln', 'Zwiebels', 'Kaperne']) {
      expect((await check({ item_id: many.itemId, without: [without] })).outcome, without).toBe(
        'found',
      );
    }
    for (const without of ['Zwiebelringe', 'Kapernäpfel']) {
      expect(await check({ item_id: many.itemId, without: [without] }), without).toMatchObject({
        outcome: 'part_not_offered',
      });
    }
    const top = shop.topped;
    expect(
      await check({ item_id: top.itemId, variant_id: top.small, extras: ['Käsesoße'] }),
    ).toMatchObject({ outcome: 'extra_unknown' });
  });

  it('names the choices given so far in a question about an extra', async () => {
    const pasta = shop.pasta;
    expect(
      await check({ item_id: pasta.itemId, choice_ids: [pasta.penne], extras: ['Pecorino'] }),
    ).toMatchObject({ outcome: 'extra_unknown', choice_ids: [pasta.penne] });
  });

  it('asks in two rounds about an unclear extra and then an unclear ingredient', async () => {
    const top = shop.topped;
    const base = { item_id: top.itemId, variant_id: top.large } as const;
    const first = await check({ ...base, extras: ['Käse', 'Schinken'], without: ['Paprika'] });
    expect(first).toMatchObject({
      outcome: 'extra_unknown',
      option_ids: [top.cheese],
      removed_ingredient_ids: [],
    });
    // Die KI ersetzt nur den erfragten Namen durch die gewaehlte Kennung und gibt alles andere wieder mit.
    const second = await check({
      ...base,
      extras: ['Käse'],
      option_ids: [top.hamCooked],
      without: ['Paprika'],
    });
    expect(second).toMatchObject({
      outcome: 'without_unknown',
      option_ids: [top.cheese, top.hamCooked],
      removed_ingredient_ids: [],
      candidates: [
        { ingredient_id: top.pepperRed, name: 'Paprika rot' },
        { ingredient_id: top.pepperYellow, name: 'Paprika gelb' },
      ],
    });
    expect(
      await check({
        ...base,
        extras: ['Käse'],
        option_ids: [top.hamCooked],
        removed_ingredient_ids: [top.pepperYellow],
      }),
    ).toMatchObject({
      outcome: 'found',
      option_ids: [top.cheese, top.hamCooked],
      removed_ingredient_ids: [top.pepperYellow],
      price_cents: 1000 + 150 + 170 - 30,
    });
  });

  it('asks about an unclear extra before an unclear ingredient', async () => {
    expect(
      await check({
        query: 'Pizza Extrawunsch',
        size: 'groß',
        extras: ['Schinken'],
        without: ['Paprika'],
      }),
    ).toMatchObject({ outcome: 'extra_unknown', next_step: 'ask_extra' });
  });

  it('asks for the size before any extra', async () => {
    expect(await check({ query: 'Pizza Extrawunsch', extras: ['Schinken'] })).toMatchObject({
      outcome: 'size_unknown',
      next_step: 'ask_size',
    });
  });

  it('asks for an open choice first, then names the price with the choice and the extra', async () => {
    const pasta = shop.pasta;
    expect(await check({ query: 'Pasta nach Wahl', extras: ['Parmesan'] })).toMatchObject({
      outcome: 'choice_needed',
      next_step: 'ask_choice',
    });
    const found = await check({
      item_id: pasta.itemId,
      choice_ids: [pasta.penne],
      extras: ['Parmesan'],
    });
    expect(found).toMatchObject({
      outcome: 'found',
      option_ids: [shop.pastaCheese],
      option_names: ['Parmesan'],
      price_cents: 980,
    });
    expect(found).toMatchObject({
      price_cents: await quotedPrice(
        {
          itemId: pasta.itemId,
          variantId: pasta.variantId,
          choiceIds: [pasta.penne],
          optionIds: [shop.pastaCheese],
        },
        'delivery',
      ),
    });
  });

  it('hands over to a person for an extra without a price for the size, never 0 €', async () => {
    const top = shop.topped;
    expect(
      await check({ item_id: top.itemId, variant_id: top.large, extras: ['Trüffelöl'] }),
    ).toEqual({ outcome: 'price_missing', next_step: 'hand_to_human' });
    expect(
      await check({ item_id: top.itemId, variant_id: top.small, extras: ['Trüffelöl'] }),
    ).toMatchObject({ outcome: 'found', price_cents: 1100 });
  });

  it('says that the dish is not available before looking at the extras', async () => {
    expect(await check({ query: 'Pizza Funghi', size: 'groß', extras: ['Ananas'] })).toMatchObject({
      outcome: 'unavailable',
      next_step: 'offer_alternative',
    });
  });
});

describe('checkMenuItem: extra or ingredient IDs that are not on the item', () => {
  it('hands over to a person for an extra or ingredient of another dish, removed ones included', async () => {
    const top = shop.topped;
    for (const args of [
      { item_id: top.itemId, variant_id: top.large, option_ids: [shop.manyExtras.salt] },
      { item_id: top.itemId, variant_id: top.large, option_ids: [top.archivedExtra] },
      {
        item_id: top.itemId,
        variant_id: top.large,
        removed_ingredient_ids: [top.archivedIngredient],
      },
      { item_id: shop.manyExtras.itemId, removed_ingredient_ids: [top.onions] },
    ]) {
      expect(await check(args), JSON.stringify(args)).toEqual({
        outcome: 'part_not_on_item',
        next_step: 'hand_to_human',
      });
    }
  });

  it('puts a foreign extra or ingredient before „not available“', async () => {
    const funghi = shop.funghi;
    for (const args of [
      { item_id: funghi.itemId, variant_id: funghi.large, option_ids: [shop.topped.cheese] },
      { item_id: funghi.itemId, removed_ingredient_ids: [shop.topped.onions] },
    ]) {
      expect(await check(args), JSON.stringify(args)).toEqual({
        outcome: 'part_not_on_item',
        next_step: 'hand_to_human',
      });
    }
  });
});

describe('checkMenuItem: a dish named with its category or its number', () => {
  const inKindShop = (args: CheckMenuItemArgs): Promise<MenuItemCheck> =>
    check(args, kindShop.tenantId);

  it.each([
    'Vesuvio',
    'Pizza Vesuvio',
    'die Pizza Vesuvio',
    'einmal die Pizza Vesuvio',
    'Vesuvio Pizza',
    'Vesuviopizza',
    'Pizzen Vesuvio',
    'Pizza Vesu',
    '29',
    'Nummer 29',
    'Nr. 29',
    'die 29',
    'neunundzwanzig',
    'die Neunundzwanzig',
    'Pizza Nummer 29',
    'Pizza Nummer neunundzwanzig',
  ])('finds the Vesuvio for „%s“', async (query) => {
    expect(await inKindShop({ query })).toMatchObject({
      outcome: 'found',
      item_id: kindShop.vesuvio,
      item_name: 'Vesuvio',
    });
  });

  it.each(['Pizza Rustica', 'Rustica Pizza', '23a', '23 a', 'dreiundzwanzig a'])(
    'takes the whole name or number in the category for „%s“, not a longer name',
    async (query) => {
      expect(await inKindShop({ query })).toMatchObject({
        outcome: 'found',
        item_id: kindShop.rustica,
      });
    },
  );

  it.each(['2', 'zwei', 'Nummer 2', '20'])(
    'never takes „%s“ silently as the start of a longer number',
    async (query) => {
      expect(await inKindShop({ query })).toEqual({
        outcome: 'not_found',
        next_step: 'offer_alternative',
      });
    },
  );

  it('asks between the numbers with a letter for a number without one', async () => {
    const result = await inKindShop({ query: '23' });
    expect(result).toMatchObject({ outcome: 'ambiguous', next_step: 'ask_which_item' });
    if (result.outcome !== 'ambiguous') return;
    expect(new Set(result.candidates.map((c) => c.item_id))).toEqual(
      new Set([kindShop.rustica, kindShop.rusticaSpecial]),
    );
  });

  it('asks with the category for one name in two categories, then takes the answer', async () => {
    const result = await inKindShop({ query: 'Rustica' });
    expect(result).toMatchObject({ outcome: 'ambiguous', next_step: 'ask_which_item' });
    if (result.outcome !== 'ambiguous') return;
    expect(new Set(result.candidates)).toEqual(
      new Set([
        { item_id: kindShop.rustica, name: 'Pizza Rustica' },
        { item_id: kindShop.rusticaPasta, name: 'Pasta Rustica' },
      ]),
    );
    expect(await inKindShop({ item_id: kindShop.rusticaPasta })).toMatchObject({
      outcome: 'found',
      item_id: kindShop.rusticaPasta,
    });
    expect(await inKindShop({ query: 'Pasta Rustica' })).toMatchObject({
      outcome: 'found',
      item_id: kindShop.rusticaPasta,
    });
    expect(await inKindShop({ query: 'die Pizza Rustica' })).toMatchObject({
      outcome: 'found',
      item_id: kindShop.rustica,
    });
  });

  it('does not repeat the category when the name carries it already', async () => {
    const result = await inKindShop({ query: 'Calzone' });
    expect(result).toMatchObject({ outcome: 'ambiguous', next_step: 'ask_which_item' });
    if (result.outcome !== 'ambiguous') return;
    expect(new Set(result.candidates)).toEqual(
      new Set([
        { item_id: kindShop.calzonePizza, name: 'Pizza Calzone' },
        { item_id: kindShop.calzoneOwn, name: 'Calzone' },
      ]),
    );
    expect(await inKindShop({ query: 'Pizza Calzone' })).toMatchObject({
      outcome: 'found',
      item_id: kindShop.calzonePizza,
    });
  });

  it('hands over to a person for twins in one category, with or without the category', async () => {
    for (const query of ['Fanta Zwilling', 'Getränke Fanta Zwilling']) {
      expect(await inKindShop({ query }), query).toEqual({
        outcome: 'indistinguishable',
        next_step: 'hand_to_human',
      });
    }
  });

  it.each(['Pizza', 'Pizzen', 'die Pizza', 'Getränke'])(
    'asks an open question for „%s“, a kind with more than five dishes',
    async (query) => {
      expect(await inKindShop({ query })).toEqual({
        outcome: 'kind_only',
        next_step: 'ask_which_item',
      });
    },
  );

  it('lists the dishes of a kind with two to five of them', async () => {
    const result = await inKindShop({ query: 'Nudeln' });
    expect(result).toMatchObject({ outcome: 'ambiguous', next_step: 'ask_which_item' });
    if (result.outcome !== 'ambiguous') return;
    expect(new Set(result.candidates)).toEqual(
      new Set([
        { item_id: kindShop.aglio, name: 'Aglio Olio' },
        { item_id: kindShop.arrabbiata, name: 'Arrabbiata' },
      ]),
    );
  });

  it.each(['Dessert', 'Desserts', 'ein Dessert'])(
    'takes the one dish of a kind for „%s“',
    async (query) => {
      expect(await inKindShop({ query })).toMatchObject({
        outcome: 'found',
        item_id: kindShop.tiramisu,
      });
    },
  );

  it.each(['Pizza Gibtsnicht', 'Pizza Tiramisu', 'Pasta Vesuvio', 'Pasta Nummer 29'])(
    'finds nothing for „%s“: the category fits, but no dish in it',
    async (query) => {
      expect(await inKindShop({ query })).toEqual({
        outcome: 'not_found',
        next_step: 'offer_alternative',
      });
    },
  );

  it.each(['Pizza Siciliana', 'Siciliana', 'Siciliana Pizza'])(
    'finds a dish switched off with its category and says it is not available: „%s“',
    async (query) => {
      expect(await inKindShop({ query })).toEqual({
        outcome: 'unavailable',
        next_step: 'offer_alternative',
        item_id: kindShop.siciliana,
        item_name: 'Siciliana',
      });
    },
  );

  it.each(['Pizza Napoli Alt', 'Napoli Alt', 'Pizza Leerpizza', 'Leerpizza'])(
    'finds nothing for „%s“, removed or without a size, also with the category',
    async (query) => {
      expect(await inKindShop({ query })).toEqual({
        outcome: 'not_found',
        next_step: 'offer_alternative',
      });
    },
  );
});

describe('checkMenuItem: a dish named as people talk', () => {
  const inKindShop = (args: CheckMenuItemArgs): Promise<MenuItemCheck> =>
    check(args, kindShop.tenantId);

  it.each([
    'Nummer 29 Vesuvio',
    'die Vesuvio, die Nummer neunundzwanzig',
    'Pizza Vesuvio bitte',
    'zwei Vesuvio',
  ])('finds the Vesuvio for „%s“', async (query) => {
    expect(await inKindShop({ query })).toMatchObject({
      outcome: 'found',
      item_id: kindShop.vesuvio,
    });
  });

  it('asks when number and name belong to different dishes', async () => {
    const result = await inKindShop({ query: 'Nummer 29 Tiramisu' });
    expect(result).toEqual({
      outcome: 'ambiguous',
      next_step: 'ask_which_item',
      candidates: [
        { item_id: kindShop.vesuvio, name: 'Vesuvio' },
        { item_id: kindShop.tiramisu, name: 'Tiramisu' },
      ],
    });
  });

  it('only asks about a dish that sounds alike, then takes the answer', async () => {
    const result = await inKindShop({ query: 'Pizza Vesufio' });
    expect(result).toEqual({
      outcome: 'similar',
      next_step: 'ask_which_item',
      candidates: [{ item_id: kindShop.vesuvio, name: 'Vesuvio' }],
    });
    expect(await inKindShop({ item_id: kindShop.vesuvio })).toMatchObject({ outcome: 'found' });
  });

  it('names the category when two dishes that sound alike share the name', async () => {
    const result = await inKindShop({ query: 'Rustika' });
    if (result.outcome !== 'similar') throw new Error('expected a question');
    expect(new Set(result.candidates)).toEqual(
      new Set([
        { item_id: kindShop.rustica, name: 'Pizza Rustica' },
        { item_id: kindShop.rusticaPasta, name: 'Pasta Rustica' },
        { item_id: kindShop.rusticaSpecial, name: 'Pizza Rustica Spezial' },
      ]),
    );
  });

  it('never offers twins that sound alike, since no answer could tell them apart', async () => {
    expect(await inKindShop({ query: 'Fanta Zwillink' })).toEqual({
      outcome: 'not_found',
      next_step: 'offer_alternative',
    });
  });
});

describe('checkMenuItem: a misheard kind and a size within the name', () => {
  it('asks with the kind in the name, so that a yes cannot mean a dish of another kind', async () => {
    expect(await check({ query: 'Pisek Vesuvio' }, kindShop.tenantId)).toEqual({
      outcome: 'similar',
      next_step: 'ask_which_item',
      candidates: [{ item_id: kindShop.vesuvio, name: 'Pizza Vesuvio' }],
    });
  });

  it.each([
    ['Pizza Margherita in klein', 'small'],
    ['Pizza Margherita in kleiner', 'small'],
    ['Pizza Margherita als große', 'large'],
    ['die große Pizza Margherita', 'large'],
  ] as const)('takes the size out of „%s“', async (query, size) => {
    expect(await check({ query })).toMatchObject({
      outcome: 'found',
      item_id: shop.margherita.itemId,
      variant_id: shop.margherita[size],
    });
  });

  it('asks about a dish that sounds alike, also when the size stands behind it', async () => {
    expect(await check({ query: 'Pisek Margerita in kleiner' })).toMatchObject({
      outcome: 'similar',
      candidates: [
        { item_id: shop.margherita.itemId, name: 'Pizza Margherita' },
        { item_id: shop.margheritaSpecial.itemId, name: 'Pizza Margherita Spezial' },
      ],
    });
  });

  it('still asks which dish when the size stands behind a name two dishes share', async () => {
    expect(await check({ query: 'Margherita in klein' })).toMatchObject({
      outcome: 'ambiguous',
      next_step: 'ask_which_item',
    });
  });

  it('finds the dish by its number when the size stands behind it', async () => {
    expect(await check({ query: 'Nummer 29 klein' }, kindShop.tenantId)).toMatchObject({
      item_id: kindShop.vesuvio,
    });
  });

  it('asks for the size when the name and the size field contradict each other', async () => {
    expect(await check({ query: 'Pizza Margherita groß', size: 'klein' })).toMatchObject({
      outcome: 'size_unknown',
      item_id: shop.margherita.itemId,
    });
    expect(await check({ query: 'Pizza Margherita groß', size: 'die große' })).toMatchObject({
      outcome: 'found',
      variant_id: shop.margherita.large,
    });
  });

  it('goes by the size in the name, not by the size ID of before', async () => {
    const args = { query: 'Pizza Margherita groß', variant_id: shop.margherita.small };
    expect(await check(args)).toMatchObject({
      outcome: 'found',
      variant_id: shop.margherita.large,
    });
  });
});

describe('checkMenuItem: name and ID in one call', () => {
  const inKindShop = (args: CheckMenuItemArgs): Promise<MenuItemCheck> =>
    check(args, kindShop.tenantId);

  it.each(['Rustica', 'Pasta Rustica', 'Pasta', 'ja genau', 'Rustika'])(
    'takes the ID when the name „%s“ fits it or fits no dish for sure',
    async (query) => {
      expect(await inKindShop({ query, item_id: kindShop.rusticaPasta })).toMatchObject({
        outcome: 'found',
        item_id: kindShop.rusticaPasta,
      });
    },
  );

  it('takes the name the caller says when it is another dish than the ID', async () => {
    expect(await inKindShop({ query: 'Vesuvio', item_id: kindShop.rusticaPasta })).toMatchObject({
      outcome: 'found',
      item_id: kindShop.vesuvio,
    });
  });

  // Die KI schickt zum neuen, verhoerten Gericht gern noch die Kennung des letzten mit.
  it.each([
    ['Pizza Vesufio', { outcome: 'similar', next_step: 'ask_which_item' }],
    ['Pizza', { next_step: 'ask_which_item' }],
  ])('asks when „%s“ can only mean another dish than the ID', async (query, question) => {
    const result = await inKindShop({ query, item_id: kindShop.rusticaPasta });
    expect(result).toMatchObject(question);
    expect(JSON.stringify(result)).not.toContain(kindShop.rusticaPasta);
  });

  it('takes the name when no dish has the ID', async () => {
    const item_id = '00000000-0000-4000-8000-000000000000';
    expect(await inKindShop({ query: 'Vesuvio', item_id })).toMatchObject({
      outcome: 'found',
      item_id: kindShop.vesuvio,
    });
  });

  it('goes by the spoken size, not by the size ID of before', async () => {
    const args = { item_id: shop.margherita.itemId, variant_id: shop.margherita.small };
    expect(await check({ ...args, size: 'doch die große' })).toMatchObject({
      outcome: 'found',
      variant_id: shop.margherita.large,
    });
    expect(await check({ ...args, size: 'die riesige' })).toMatchObject({
      outcome: 'size_unknown',
    });
    // Die Groesse eines anderen Gerichts zaehlt neben den Worten des Gastes nicht.
    expect(
      await check({ ...args, variant_id: shop.partyTray.partyLarge, size: 'groß' }),
    ).toMatchObject({ outcome: 'found', variant_id: shop.margherita.large });
  });
});
