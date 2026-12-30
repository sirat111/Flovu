import { checkMenuItem } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedAlwaysOpen,
  seedCategory,
  seedChoice,
  seedChoiceGroup,
  seedItem,
  seedMenu,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import type { CheckMenuItemArgs, MenuItemCheck } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Ein Getraenk ueber seine Sorte finden: Fuehrt die Karte „Cola“ nur als Auswahl eines Getraenks, findet „Cola“ das
// Getraenk mit schon gesetzter Auswahl. Getraenk heisst: Artikel mit vollem Steuersatz; Speisen tragen den ermaessigten,
// ihre Auswahl (Nudelsorte, Sosse) ergibt nie einen Treffer. Es wird nie geraten: Passt mehr als eines, wird gefragt.
// Als Laufzeitrolle gegen echtes PostgreSQL, die Uhr hereingereicht. Alle Namen sind erfunden.

const NOW = TUESDAY_NOON_BERLIN;
const SMALL = '0,2 l';
const LARGE = '0,4 l';
const ORANGE_SURCHARGE = 20;
const CAN_PRICE = 250;

interface Drink {
  readonly itemId: string;
  readonly variantId: string;
}

interface Shop {
  readonly tenantId: string;
  readonly can: Drink & {
    readonly cola: string;
    readonly colaZero: string;
    readonly orange: string;
  };
  readonly bottle: Drink & { readonly cola: string; readonly lemon: string };
  readonly water: Drink;
  readonly nectar: {
    readonly itemId: string;
    readonly small: string;
    readonly large: string;
    readonly apple: string;
    readonly cherry: string;
  };
  readonly spritzer: Drink & {
    readonly cooling: string;
    readonly rhubarb: string;
    readonly currant: string;
    readonly withIce: string;
    readonly noIce: string;
  };
  readonly grape: string;
  readonly multivitamin: string;
  readonly fruitSpritzer: string;
}

interface OtherShop {
  readonly tenantId: string;
  readonly tonic: string;
  readonly colaWheat: string;
  readonly mixed: Drink & { readonly cola: string; readonly elder: string };
}

let migrator: DbClient;
let shop: Shop;
let other: OtherShop;

// Ein Artikel mit einem Preis und Wahlgruppen; jede Gruppe mit ihren Sorten in der Reihenfolge der Karte.
async function seedArticle(
  t: string,
  categoryId: string,
  name: string,
  more: {
    readonly taxRate?: 'standard' | 'reduced';
    readonly priceCents?: number;
    readonly available?: boolean;
    readonly archivedAt?: string;
    readonly sortOrder?: number;
    readonly groups?: readonly {
      readonly name: string;
      readonly choices: readonly { readonly name: string; readonly surchargeCents?: number }[];
    }[];
  } = {},
): Promise<Drink & { readonly groupIds: readonly string[]; readonly choices: readonly string[] }> {
  const itemId = await seedItem(migrator, t, categoryId, {
    name,
    taxRate: more.taxRate ?? 'standard',
    available: more.available ?? true,
    archivedAt: more.archivedAt ?? null,
    sortOrder: more.sortOrder ?? 0,
  });
  const variantId = await seedVariant(migrator, t, itemId, {
    name: 'Standard',
    priceCents: more.priceCents ?? 300,
  });
  const groupIds: string[] = [];
  const choices: string[] = [];
  for (const [groupOrder, group] of (more.groups ?? []).entries()) {
    const groupId = await seedChoiceGroup(migrator, t, itemId, {
      name: group.name,
      sortOrder: groupOrder,
    });
    groupIds.push(groupId);
    for (const [choiceOrder, choice] of group.choices.entries()) {
      choices.push(
        await seedChoice(migrator, t, {
          itemId,
          groupId,
          name: choice.name,
          surchargeCents: choice.surchargeCents ?? 0,
          sortOrder: choiceOrder,
        }),
      );
    }
  }
  return { itemId, variantId, groupIds, choices };
}

function at(ids: readonly string[], index: number): string {
  const id = ids[index];
  if (id === undefined) throw new Error('seed: missing id');
  return id;
}

async function seedShop(): Promise<Shop> {
  const t = (await seedTenant(migrator, { name: 'Pizzeria Getränkesorte (erfunden)' })).id;
  await seedAlwaysOpen(migrator, t);
  const menuId = await seedMenu(migrator, t);
  const drinks = await seedCategory(migrator, t, menuId, { name: 'Getränke', sortOrder: 0 });
  const pasta = await seedCategory(migrator, t, menuId, { name: 'Pasta', sortOrder: 1 });
  const sides = await seedCategory(migrator, t, menuId, { name: 'Beilagen', sortOrder: 2 });
  const mains = await seedCategory(migrator, t, menuId, { name: 'Hauptgerichte', sortOrder: 3 });
  const sort = (...names: readonly string[]) => ({
    name: 'Sorte',
    choices: names.map((name) => ({ name })),
  });

  const can = await seedArticle(t, drinks, 'Softdrink Dose', {
    priceCents: CAN_PRICE,
    sortOrder: 0,
    groups: [
      {
        name: 'Sorte',
        choices: [
          { name: 'Cola' },
          { name: 'Cola Zero' },
          { name: 'Orange', surchargeCents: ORANGE_SURCHARGE },
        ],
      },
    ],
  });
  const bottle = await seedArticle(t, drinks, 'Softdrink Flasche', {
    priceCents: 350,
    sortOrder: 1,
    groups: [sort('Cola', 'Zitrone')],
  });
  const water = await seedArticle(t, drinks, 'Mineralwasser', { priceCents: 200, sortOrder: 2 });

  // Zwei Groessen und eine Sorte.
  const nectarId = await seedItem(migrator, t, drinks, { name: 'Fruchtnektar', sortOrder: 3 });
  const small = await seedVariant(migrator, t, nectarId, {
    name: SMALL,
    priceCents: 220,
    sortOrder: 0,
  });
  const large = await seedVariant(migrator, t, nectarId, {
    name: LARGE,
    priceCents: 320,
    sortOrder: 1,
  });
  const nectarGroup = await seedChoiceGroup(migrator, t, nectarId, { name: 'Sorte' });
  const apple = await seedChoice(migrator, t, {
    itemId: nectarId,
    groupId: nectarGroup,
    name: 'Apfel',
    sortOrder: 0,
  });
  const cherry = await seedChoice(migrator, t, {
    itemId: nectarId,
    groupId: nectarGroup,
    name: 'Kirsche',
    sortOrder: 1,
  });

  // Zwei Gruppen: die Sorte und, ob mit Eis. Auswahlen mit „mit“ oder „ohne“ nennen nie eine Sorte.
  const spritzer = await seedArticle(t, drinks, 'Schorle', {
    sortOrder: 4,
    groups: [
      sort('Rhabarber', 'Johannisbeere'),
      { name: 'Kühlung', choices: [{ name: 'mit Eis' }, { name: 'ohne Eis' }] },
    ],
  });

  // Zwei zusammengesetzte Namen mit demselben Ende.
  const grape = await seedArticle(t, drinks, 'Traubensaft', { sortOrder: 5 });
  const multivitamin = await seedArticle(t, drinks, 'Multivitaminsaft', { sortOrder: 6 });

  // Ausgeschaltet und entfernt, beide mit einer Sorte.
  const fruitSpritzer = await seedArticle(t, drinks, 'Fruchtschorle', {
    sortOrder: 7,
    available: false,
    groups: [sort('Pfirsich')],
  });
  await seedArticle(t, drinks, 'Altlimonade', {
    sortOrder: 8,
    archivedAt: '2026-09-01T00:00:00.000Z',
    groups: [sort('Maracuja')],
  });

  // Speisen mit Auswahl und einem zusammengesetzten Wort im Namen.
  await seedArticle(t, pasta, 'Pasta Mista', {
    taxRate: 'reduced',
    priceCents: 900,
    groups: [{ name: 'Nudelsorte', choices: [{ name: 'Penne' }, { name: 'Spaghetti' }] }],
  });
  await seedArticle(t, sides, 'Pommes', {
    taxRate: 'reduced',
    priceCents: 400,
    groups: [{ name: 'Soße', choices: [{ name: 'Ketchup' }, { name: 'Mayonnaise' }] }],
  });
  await seedArticle(t, mains, 'Braten mit Bratensaft', { taxRate: 'reduced', priceCents: 1400 });

  return {
    tenantId: t,
    can: {
      itemId: can.itemId,
      variantId: can.variantId,
      cola: at(can.choices, 0),
      colaZero: at(can.choices, 1),
      orange: at(can.choices, 2),
    },
    bottle: {
      itemId: bottle.itemId,
      variantId: bottle.variantId,
      cola: at(bottle.choices, 0),
      lemon: at(bottle.choices, 1),
    },
    water: { itemId: water.itemId, variantId: water.variantId },
    nectar: { itemId: nectarId, small, large, apple, cherry },
    spritzer: {
      itemId: spritzer.itemId,
      variantId: spritzer.variantId,
      cooling: at(spritzer.groupIds, 1),
      rhubarb: at(spritzer.choices, 0),
      currant: at(spritzer.choices, 1),
      withIce: at(spritzer.choices, 2),
      noIce: at(spritzer.choices, 3),
    },
    grape: grape.itemId,
    multivitamin: multivitamin.itemId,
    fruitSpritzer: fruitSpritzer.itemId,
  };
}

// Ein zweites Restaurant: ein Artikel, der so heisst wie eine Sorte, einer, dessen Name mit einer Sorte beginnt, und
// eine Sorte, die das erste Restaurant nicht fuehrt.
async function seedOtherShop(): Promise<OtherShop> {
  const t = (await seedTenant(migrator, { name: 'Biergarten Getränkesorte (erfunden)' })).id;
  await seedAlwaysOpen(migrator, t);
  const menuId = await seedMenu(migrator, t);
  const drinks = await seedCategory(migrator, t, menuId, { name: 'Getränke', sortOrder: 0 });
  const tonic = await seedArticle(t, drinks, 'Tonic', { sortOrder: 0 });
  const colaWheat = await seedArticle(t, drinks, 'Cola-Weizen', { sortOrder: 1 });
  const mixed = await seedArticle(t, drinks, 'Longdrink', {
    sortOrder: 2,
    groups: [
      { name: 'Sorte', choices: [{ name: 'Tonic' }, { name: 'Cola' }, { name: 'Holunder' }] },
    ],
  });
  return {
    tenantId: t,
    tonic: tonic.itemId,
    colaWheat: colaWheat.itemId,
    mixed: {
      itemId: mixed.itemId,
      variantId: mixed.variantId,
      cola: at(mixed.choices, 1),
      elder: at(mixed.choices, 2),
    },
  };
}

function check(args: CheckMenuItemArgs, tenantId = shop.tenantId): Promise<MenuItemCheck> {
  return withTenant(tenantId, (tx) => checkMenuItem(tx, args, { now: NOW }));
}

const NOT_FOUND = { outcome: 'not_found', next_step: 'offer_alternative' } as const;

// Der Treffer „Softdrink Dose“ mit genau einer Sorte; ohne Bestellart rechnet der Kern mit Lieferung.
function canWith(choiceId: string, choiceName: string, priceCents: number) {
  return {
    outcome: 'found',
    next_step: 'proceed',
    item_id: shop.can.itemId,
    variant_id: shop.can.variantId,
    item_name: 'Softdrink Dose',
    variant_name: null,
    price_cents: priceCents,
    option_ids: [],
    option_names: [],
    removed_ingredient_ids: [],
    removed_names: [],
    choice_ids: [choiceId],
    choice_names: [choiceName],
  } as const;
}

beforeAll(async () => {
  migrator = await connectMigrator();
  shop = await seedShop();
  other = await seedOtherShop();
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('checkMenuItem: a drink named by the flavour only one drink has', () => {
  it.each(['Orange', 'eine Orange bitte', 'Orange Dose', 'Getränk Orange'])(
    'finds the can with the flavour set and its surcharge for „%s“',
    async (query) => {
      expect(await check({ query })).toEqual(
        canWith(shop.can.orange, 'Orange', CAN_PRICE + ORANGE_SURCHARGE),
      );
    },
  );

  it.each(['Dose Cola', 'Cola Dose'])(
    'finds the can for „%s“, since the other word stands in its name',
    async (query) => {
      expect(await check({ query })).toEqual(canWith(shop.can.cola, 'Cola', CAN_PRICE));
    },
  );
});

describe('checkMenuItem: a flavour two drinks have', () => {
  it('asks which drink, naming drink and flavour, with the ID of the flavour of each', async () => {
    const result = await check({ query: 'Cola' });
    expect(result).toMatchObject({ outcome: 'ambiguous', next_step: 'ask_which_item' });
    if (result.outcome !== 'ambiguous') return;
    // „Cola Zero“ gleicht „Cola“ nicht genau und steht darum nicht dabei.
    expect(result.candidates).toHaveLength(2);
    expect(result.candidates).toEqual(
      expect.arrayContaining([
        { item_id: shop.can.itemId, name: 'Softdrink Dose Cola', choice_ids: [shop.can.cola] },
        {
          item_id: shop.bottle.itemId,
          name: 'Softdrink Flasche Cola',
          choice_ids: [shop.bottle.cola],
        },
      ]),
    );
  });

  it('takes the answer as item and flavour IDs from the question', async () => {
    expect(await check({ item_id: shop.can.itemId, choice_ids: [shop.can.cola] })).toEqual(
      canWith(shop.can.cola, 'Cola', CAN_PRICE),
    );
  });

  it('takes the flavour of the chosen drink when the answer repeats the flavour with the item ID', async () => {
    expect(await check({ query: 'Cola', item_id: shop.bottle.itemId })).toMatchObject({
      outcome: 'found',
      item_id: shop.bottle.itemId,
      variant_id: shop.bottle.variantId,
      choice_ids: [shop.bottle.cola],
      choice_names: ['Cola'],
    });
  });

  // Schon heute so: Die Kennung allein nennt keine Sorte.
  it('still asks for the flavour when only the item ID comes', async () => {
    const result = await check({ item_id: shop.can.itemId });
    expect(result).toMatchObject({
      outcome: 'choice_needed',
      next_step: 'ask_choice',
      item_id: shop.can.itemId,
    });
    expect(result).not.toHaveProperty('choice_ids');
  });
});

describe('checkMenuItem: a flavour of a drink with two sizes', () => {
  it('asks for the size and keeps the flavour, then takes size and flavour', async () => {
    const result = await check({ query: 'Apfel' });
    expect(result).toMatchObject({
      outcome: 'size_unknown',
      next_step: 'ask_size',
      item_id: shop.nectar.itemId,
      choice_ids: [shop.nectar.apple],
      sizes: [
        { variant_id: shop.nectar.small, name: SMALL },
        { variant_id: shop.nectar.large, name: LARGE },
      ],
    });
    expect(
      await check({ item_id: shop.nectar.itemId, size: LARGE, choice_ids: [shop.nectar.apple] }),
    ).toMatchObject({
      outcome: 'found',
      item_id: shop.nectar.itemId,
      variant_id: shop.nectar.large,
      variant_name: LARGE,
      choice_ids: [shop.nectar.apple],
      choice_names: ['Apfel'],
    });
  });

  it('finds the drink at once when the size comes with the flavour', async () => {
    expect(await check({ query: 'Apfel', size: LARGE })).toMatchObject({
      outcome: 'found',
      item_id: shop.nectar.itemId,
      variant_id: shop.nectar.large,
      choice_ids: [shop.nectar.apple],
      choice_names: ['Apfel'],
    });
  });
});

describe('checkMenuItem: a drink with a second choice group', () => {
  it('sets the flavour and asks only for the group still open', async () => {
    const result = await check({ query: 'Rhabarber' });
    expect(result).toMatchObject({
      outcome: 'choice_needed',
      next_step: 'ask_choice',
      item_id: shop.spritzer.itemId,
      variant_id: shop.spritzer.variantId,
      choice_ids: [shop.spritzer.rhubarb],
      groups: [
        {
          group_id: shop.spritzer.cooling,
          name: 'Kühlung',
          choices: [
            { choice_id: shop.spritzer.withIce, name: 'mit Eis' },
            { choice_id: shop.spritzer.noIce, name: 'ohne Eis' },
          ],
        },
      ],
    });
  });
});

describe('checkMenuItem: flavour in words and flavour IDs together', () => {
  it('goes by the flavour the guest says, not by the ID of another flavour of the same group', async () => {
    for (const query of ['Orange', 'Softdrink Dose Orange']) {
      expect(await check({ query, choice_ids: [shop.can.cola] }), query).toEqual(
        canWith(shop.can.orange, 'Orange', CAN_PRICE + ORANGE_SURCHARGE),
      );
    }
  });

  // Wie beim Gericht: Die Kennung waehlt unter dem, was das Wort trifft; „Cola“ trifft auch „Cola Zero“.
  it('takes the flavour ID when the words fit that flavour too', async () => {
    expect(
      await check({ query: 'Cola', item_id: shop.can.itemId, choice_ids: [shop.can.colaZero] }),
    ).toEqual(canWith(shop.can.colaZero, 'Cola Zero', CAN_PRICE));
  });

  it('goes by the IDs when the words name no flavour of the drink', async () => {
    expect(await check({ query: 'Softdrink Dose', choice_ids: [shop.can.colaZero] })).toEqual(
      canWith(shop.can.colaZero, 'Cola Zero', CAN_PRICE),
    );
  });

  it('keeps the choice of another group, whatever flavour the guest says', async () => {
    const said = await check({ query: 'Johannisbeere', choice_ids: [shop.spritzer.withIce] });
    expect(said).toMatchObject({ outcome: 'found', item_id: shop.spritzer.itemId });
    if (said.outcome !== 'found') return;
    expect(new Set(said.choice_ids)).toEqual(
      new Set([shop.spritzer.currant, shop.spritzer.withIce]),
    );

    const changed = await check({
      query: 'Johannisbeere',
      choice_ids: [shop.spritzer.rhubarb, shop.spritzer.withIce],
    });
    expect(changed).toMatchObject({ outcome: 'found', item_id: shop.spritzer.itemId });
    if (changed.outcome !== 'found') return;
    expect(new Set(changed.choice_ids)).toEqual(
      new Set([shop.spritzer.currant, shop.spritzer.withIce]),
    );
  });
});

describe('checkMenuItem: a part of a compound drink name', () => {
  it.each(['Wasser', 'ein Wasser', 'Mineral Wasser'])(
    'finds the mineral water for „%s“',
    async (query) => {
      const result = await check({ query });
      expect(result).toMatchObject({
        outcome: 'found',
        item_id: shop.water.itemId,
        variant_id: shop.water.variantId,
        item_name: 'Mineralwasser',
      });
      expect(result).not.toHaveProperty('choice_ids');
    },
  );

  it('asks between two drinks whose names end alike, never a dish with the word in its name', async () => {
    const result = await check({ query: 'Saft' });
    expect(result).toMatchObject({ outcome: 'ambiguous', next_step: 'ask_which_item' });
    if (result.outcome !== 'ambiguous') return;
    expect(new Set(result.candidates.map((c) => c.item_id))).toEqual(
      new Set([shop.grape, shop.multivitamin]),
    );
  });
});

describe('checkMenuItem: never a hit on the choices of a dish', () => {
  // Schon heute so; der Steuersatz haelt Nudelsorten, Sossen und „mit Eis“ auch kuenftig heraus.
  it.each(['Penne', 'Spaghetti', 'Ketchup', 'Mayonnaise', 'Eis', 'mit Eis', 'ohne Eis'])(
    'finds nothing for „%s“',
    async (query) => {
      expect(await check({ query })).toEqual(NOT_FOUND);
    },
  );
});

describe('checkMenuItem: an item named like a flavour', () => {
  // Schon heute so: Der Name eines Artikels geht vor.
  it('takes the item whose whole name is the flavour', async () => {
    const result = await check({ query: 'Tonic' }, other.tenantId);
    expect(result).toMatchObject({ outcome: 'found', item_id: other.tonic });
    expect(result).not.toHaveProperty('choice_ids');
  });

  it('asks between an item whose name starts with the flavour and the drink with the flavour', async () => {
    const result = await check({ query: 'Cola' }, other.tenantId);
    expect(result).toMatchObject({ outcome: 'ambiguous', next_step: 'ask_which_item' });
    if (result.outcome !== 'ambiguous') return;
    expect(result.candidates).toHaveLength(2);
    expect(result.candidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ item_id: other.colaWheat }),
        { item_id: other.mixed.itemId, name: 'Longdrink Cola', choice_ids: [other.mixed.cola] },
      ]),
    );
  });
});

describe('checkMenuItem: a flavour that only sounds alike', () => {
  it('asks with drink and flavour in the name, never finds it', async () => {
    const result = await check({ query: 'Kohla' });
    expect(result).toMatchObject({ outcome: 'similar', next_step: 'ask_which_item' });
    if (result.outcome !== 'similar') return;
    expect(result.candidates).toEqual(
      expect.arrayContaining([
        { item_id: shop.can.itemId, name: 'Softdrink Dose Cola', choice_ids: [shop.can.cola] },
        {
          item_id: shop.bottle.itemId,
          name: 'Softdrink Flasche Cola',
          choice_ids: [shop.bottle.cola],
        },
      ]),
    );
  });
});

describe('checkMenuItem: a flavour of a drink switched off or removed', () => {
  it('says that the drink switched off is not available', async () => {
    expect(await check({ query: 'Pfirsich' })).toEqual({
      outcome: 'unavailable',
      next_step: 'offer_alternative',
      item_id: shop.fruitSpritzer,
      item_name: 'Fruchtschorle',
    });
  });

  it('finds nothing for a flavour of a removed drink', async () => {
    expect(await check({ query: 'Maracuja' })).toEqual(NOT_FOUND);
  });
});

describe('checkMenuItem: flavours of two restaurants', () => {
  it('finds a flavour only on the menu of its own restaurant', async () => {
    expect(await check({ query: 'Holunder' })).toEqual(NOT_FOUND);
    expect(await check({ query: 'Holunder' }, other.tenantId)).toMatchObject({
      outcome: 'found',
      item_id: other.mixed.itemId,
      choice_ids: [other.mixed.elder],
      choice_names: ['Holunder'],
    });
    expect(await check({ query: 'Orange' }, other.tenantId)).toEqual(NOT_FOUND);
    expect(await check({ query: 'Orange' })).toMatchObject({
      outcome: 'found',
      item_id: shop.can.itemId,
    });
  });
});
