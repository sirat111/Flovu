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
  seedItem,
  seedMenu,
  seedOfferItem,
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

  return {
    tenantId: t,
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

function check(args: CheckMenuItemArgs, tenantId = shop.tenantId): Promise<MenuItemCheck> {
  return withTenant(tenantId, (tx) => checkMenuItem(tx, args, { now: NOW }));
}

// Der Preis eines Stuecks, wie ihn die eine Rechnung fuer genau diese Position nennt.
async function quotedPrice(
  item: { readonly itemId: string; readonly variantId: string },
  orderType: OrderType,
): Promise<number> {
  const items = [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }] as const;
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
    });
  });

  it('matches the size by normalised name, equal or as prefix', async () => {
    for (const [size, variant] of [
      ['GROSS', shop.margherita.large],
      ['groß (32 cm)', shop.margherita.large],
      ['  Groß ', shop.margherita.large],
      ['klein', shop.margherita.small],
      ['KLEIN (26 CM)', shop.margherita.small],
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

  it('lists at most five candidates, all of them on the menu', async () => {
    const result = await check({ query: 'Pizza' });
    expect(result.outcome).toBe('ambiguous');
    if (result.outcome !== 'ambiguous') return;
    expect(result.candidates).toHaveLength(5);
    const names = result.candidates.map((c) => c.name);
    expect(names).not.toContain(shop.archivedName);
    expect(names).not.toContain(shop.sizelessName);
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
