import { checkMenuItem } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedComboComponent,
  seedComboComponentItem,
  seedComboOffer,
  seedItem,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import type { CheckMenuItemArgs, MenuItemCheck } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MONDAY, seedOfferShop, type OfferShop } from './helpers/offer-shop.js';

// Ein Angebot der Karte per Namen (ADR 0065, Nachtrag zur Akteur-Art `voice`): Der Gast nennt die Kombi, die KI bekommt
// Kennung und Bestandteile, nie einen Preis. Ein gleichnamiges Gericht geht vor. Als Laufzeitrolle gegen echtes
// PostgreSQL, die Uhr hereingereicht, alles erfunden.

const MONDAY_NOON = new Date('2026-11-16T11:00:00.000Z');
const TUESDAY_NOON = new Date('2026-11-17T11:00:00.000Z');

describe('checkMenuItem with the name of a combo', () => {
  let migrator: DbClient;
  let a: OfferShop;
  let b: OfferShop;
  let duo: string;
  let feast: string;
  let chefDish: string;

  async function combo(
    shop: OfferShop,
    change: NonNullable<Parameters<typeof seedComboOffer>[2]>,
  ): Promise<string> {
    const offerId = await seedComboOffer(migrator, shop.tenantId, {
      weekdays: [MONDAY],
      orderTypes: ['pickup', 'delivery'],
      ...change,
    });
    const pizza = await seedComboComponent(migrator, shop.tenantId, {
      offerId,
      sortOrder: 0,
      quantity: 2,
      includedToppingCount: 1,
      categoryId: shop.pizza,
      sizeId: shop.s28,
    });
    await seedComboComponentItem(migrator, shop.tenantId, {
      componentId: pizza,
      itemId: shop.salami,
      role: 'exclude',
    });
    const drink = await seedComboComponent(migrator, shop.tenantId, { offerId, sortOrder: 1 });
    await seedComboComponentItem(migrator, shop.tenantId, {
      componentId: drink,
      itemId: shop.penne,
    });
    await seedComboComponentItem(migrator, shop.tenantId, {
      componentId: drink,
      itemId: shop.cola,
      sizeId: shop.sDrink,
    });
    return offerId;
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedOfferShop(migrator, 'Kombi-Name A');
    b = await seedOfferShop(migrator, 'Kombi-Name B');
    duo = await combo(a, { name: 'Abendrunde' });
    feast = await combo(a, { name: 'Festmahl klein', orderTypes: ['delivery'] });
    await combo(a, { name: 'Festmahl groß', orderTypes: ['delivery'] });
    await combo(a, { name: 'Zwillingsrunde' });
    await combo(a, { name: 'zwillingsrunde' });
    await combo(a, { name: 'Pausiert', active: false });
    // Dasselbe Wort als Gericht und als Angebot.
    await combo(a, { name: 'Küchenchef' });
    chefDish = await seedItem(migrator, a.tenantId, a.pasta, { name: 'Küchenchef' });
    await seedVariant(migrator, a.tenantId, chefDish, { name: 'Standard', priceCents: 1190 });
    await combo(b, { name: 'Nachbarrunde' });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const check = (
    args: CheckMenuItemArgs,
    now = MONDAY_NOON,
    shop: OfferShop = a,
  ): Promise<MenuItemCheck> => withTenant(shop.tenantId, (tx) => checkMenuItem(tx, args, { now }));

  it('gives the identifier and what belongs to it, in the order of the combo, without a price', async () => {
    const result = await check({ query: 'Abendrunde' });
    expect(result).toEqual({
      outcome: 'combo_found',
      next_step: 'proceed',
      offer_id: duo,
      name: 'Abendrunde',
      parts: [
        {
          quantity: 2,
          included_topping_count: 1,
          choices: ['Pizza 28 cm'],
          exceptions: ['Pizza Salami (erfunden)'],
          more: false,
        },
        {
          quantity: 1,
          included_topping_count: 0,
          choices: ['Cola (erfunden) 0,5 l', 'Penne Testfall (erfunden)'],
          exceptions: [],
          more: false,
        },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/cents/);
  });

  it('takes the offer the guest names, not the dish whose ID comes along', async () => {
    const result = await check({ query: 'Abendrunde', item_id: chefDish });
    expect(result).toMatchObject({ outcome: 'combo_found', offer_id: duo });
    // Dasselbe Wort als Gericht: Die Kennung gehört dazu.
    expect(await check({ query: 'Küchenchef', item_id: chefDish })).toMatchObject({
      outcome: 'found',
      item_id: chefDish,
    });
  });

  it.each(['das Angebot Abendrunde', 'die Abendrunde', 'Kombi Abendrunde', 'ABENDRUNDE', 'Abend'])(
    'finds it when the guest says „%s“',
    async (query) => {
      expect(await check({ query })).toMatchObject({ outcome: 'combo_found', offer_id: duo });
    },
  );

  it('asks which one when the name fits several, and takes the full name as the answer', async () => {
    expect(await check({ query: 'Festmahl' })).toEqual({
      outcome: 'combo_ambiguous',
      next_step: 'ask_which_item',
      names: expect.arrayContaining(['Festmahl klein', 'Festmahl groß']),
    });
    expect(await check({ query: 'Festmahl klein' })).toMatchObject({
      outcome: 'combo_found',
      offer_id: feast,
    });
  });

  it('hands over when two combos cannot be told apart by name', async () => {
    expect(await check({ query: 'Zwillingsrunde' })).toEqual({
      outcome: 'indistinguishable',
      next_step: 'hand_to_human',
    });
  });

  it.each(['Küchenchef', 'die Küchenchef', 'einmal Küchenchef'])(
    'prefers the dish of the same name when the guest says „%s“',
    async (query) => {
      expect(await check({ query })).toMatchObject({ outcome: 'found', item_id: chefDish });
    },
  );

  it('takes the combo of the same name when the guest asks for the offer', async () => {
    expect(await check({ query: 'das Angebot Küchenchef' })).toMatchObject({
      outcome: 'combo_found',
    });
  });

  it('does not take an article and one word as a combo that only contains the word', async () => {
    expect(await check({ query: 'eine Runde' })).toMatchObject({ outcome: 'not_found' });
    expect(await check({ query: 'ein Festmahl' })).toMatchObject({ outcome: 'not_found' });
    expect(await check({ query: 'das Angebot Festmahl' })).toMatchObject({
      outcome: 'combo_ambiguous',
    });
  });

  it('is not available when the size it needs is gone', async () => {
    const offerId = await seedComboOffer(migrator, a.tenantId, {
      name: 'Riesenrunde',
      priceCents: 500,
    });
    await seedComboComponent(migrator, a.tenantId, {
      offerId,
      categoryId: a.pizza,
      sizeId: a.sGone,
    });
    expect(await check({ query: 'Riesenrunde' })).toMatchObject({ outcome: 'combo_unavailable' });
  });

  it('prefers a dish the search finds over a combo that only starts alike', async () => {
    expect(await check({ query: 'Penne' })).toMatchObject({
      outcome: 'found',
      item_id: a.penne,
    });
  });

  it('is not available on another day or for another order type', async () => {
    const unavailable = { outcome: 'combo_unavailable', next_step: 'offer_alternative' };
    expect(await check({ query: 'Abendrunde' }, TUESDAY_NOON)).toEqual({
      ...unavailable,
      name: 'Abendrunde',
    });
    expect(await check({ query: 'Festmahl klein', order_type: 'pickup' })).toEqual({
      ...unavailable,
      name: 'Festmahl klein',
    });
    expect(await check({ query: 'Festmahl klein', order_type: 'delivery' })).toMatchObject({
      outcome: 'combo_found',
    });
  });

  it('does not know a combo the owner switched off', async () => {
    const result = await check({ query: 'Pausiert' });
    expect(result).not.toHaveProperty('offer_id');
    expect(result.outcome).not.toBe('combo_found');
  });

  it('is not available when a dish that belongs to it is gone', async () => {
    const gone = await seedItem(migrator, a.tenantId, a.pasta, {
      name: 'Penne Vorbei (erfunden)',
      archivedAt: '2026-11-01T10:00:00.000Z',
    });
    const offerId = await seedComboOffer(migrator, a.tenantId, {
      name: 'Leerrunde',
      priceCents: 500,
    });
    const componentId = await seedComboComponent(migrator, a.tenantId, { offerId });
    await seedComboComponentItem(migrator, a.tenantId, { componentId, itemId: gone });
    expect(await check({ query: 'Leerrunde' })).toEqual({
      outcome: 'combo_unavailable',
      next_step: 'offer_alternative',
      name: 'Leerrunde',
    });
  });

  it('two-tenant: a combo of another restaurant is not on the menu', async () => {
    expect(await check({ query: 'Nachbarrunde' }, MONDAY_NOON, b)).toMatchObject({
      outcome: 'combo_found',
    });
    expect(await check({ query: 'Nachbarrunde' })).toEqual({
      outcome: 'not_found',
      next_step: 'offer_alternative',
    });
    expect(await check({ query: 'Abendrunde' }, MONDAY_NOON, b)).toEqual({
      outcome: 'not_found',
      next_step: 'offer_alternative',
    });
  });
});

// Die Kategorie zaehlt bei der Suche nach dem Gericht mit; der Vorrang des Gerichts vor der Kombi bleibt: Ein genauer
// Treffer schlaegt jede Kombi, eine Kombi genau dieses Namens schlaegt einen ungenauen Treffer und die blosse Sorte, eine
// Kombi auf einen Teil des Namens gilt nur ohne jedes Gericht.
describe('checkMenuItem with a category against the name of a combo', () => {
  let migrator: DbClient;
  let shop: OfferShop;
  let vesuvio: string;
  const offers = new Map<string, string>();

  beforeAll(async () => {
    migrator = await connectMigrator();
    shop = await seedOfferShop(migrator, 'Kombi-Kategorie');
    vesuvio = await seedItem(migrator, shop.tenantId, shop.pizza, { name: 'Vesuvio' });
    await seedVariant(migrator, shop.tenantId, vesuvio, { name: '28 cm', priceCents: 990 });
    for (const name of ['Pizza Vesuvio', 'Pastaliebe', 'Getränke', 'Pizza Funghi']) {
      const offerId = await seedComboOffer(migrator, shop.tenantId, { name });
      const componentId = await seedComboComponent(migrator, shop.tenantId, { offerId });
      await seedComboComponentItem(migrator, shop.tenantId, { componentId, itemId: shop.penne });
      offers.set(name, offerId);
    }
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const check = (args: CheckMenuItemArgs): Promise<MenuItemCheck> =>
    withTenant(shop.tenantId, (tx) => checkMenuItem(tx, args, { now: MONDAY_NOON }));

  it('takes the dish named with its category over a combo of the same name', async () => {
    expect(await check({ query: 'Pizza Vesuvio' })).toMatchObject({
      outcome: 'found',
      item_id: vesuvio,
    });
  });

  it('takes the one dish of a kind over a combo that only starts with the kind', async () => {
    expect(await check({ query: 'Pasta' })).toMatchObject({
      outcome: 'found',
      item_id: shop.penne,
    });
  });

  it('takes a combo of exactly the spoken name over the kind and over a longer dish name', async () => {
    expect(await check({ query: 'Getränke' })).toMatchObject({
      outcome: 'combo_found',
      offer_id: offers.get('Getränke'),
    });
    expect(await check({ query: 'Pizza Funghi' })).toMatchObject({
      outcome: 'combo_found',
      offer_id: offers.get('Pizza Funghi'),
    });
  });

  it('takes a combo by a part of its name when no dish fits at all', async () => {
    expect(await check({ query: 'Pastalie' })).toMatchObject({
      outcome: 'combo_found',
      offer_id: offers.get('Pastaliebe'),
    });
  });
});
