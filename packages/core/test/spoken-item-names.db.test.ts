import { checkMenuItem } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedCategory,
  seedItem,
  seedMenu,
  seedOrderableItem,
  seedTenant,
  seedVariant,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import type { CheckMenuItemArgs, MenuItemCheck } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  createdFromQuote,
  orderFromQuote,
  pickupDraft,
  savedQuote,
  saveQuote,
} from './helpers/stored-quotes.js';

// Fuehrt die Karte einen Namen in zwei Kategorien, hoert der Gast ihn mit der Kategorie: in der Bestaetigung und in der
// Zusammenfassung. Sonst klaenge das falsche der beiden Gerichte wie das richtige. Die Bestellung behaelt den Namen der
// Karte. Als Laufzeitrolle gegen echtes PostgreSQL, erfundene Karten.

interface Shop {
  readonly id: string;
  readonly pizza: string;
  readonly pasta: string;
}

let migrator: DbClient;
let a: Shop;
let b: Shop;
let rusticaPizza: OrderableItem;
let rusticaPasta: OrderableItem;
let vesuvioA: OrderableItem;
let sized: string;

async function seedShop(name: string): Promise<Shop> {
  const { id } = await seedTenant(migrator, { name });
  await seedAlwaysOpen(migrator, id);
  const menuId = await seedMenu(migrator, id);
  const pizza = await seedCategory(migrator, id, menuId, { name: 'Pizza', sortOrder: 0 });
  const pasta = await seedCategory(migrator, id, menuId, { name: 'Pasta', sortOrder: 1 });
  return { id, pizza, pasta };
}

function check(shop: Shop, args: CheckMenuItemArgs): Promise<MenuItemCheck> {
  return withTenant(shop.id, (tx) => checkMenuItem(tx, args, { now: TUESDAY_NOON_BERLIN }));
}

beforeAll(async () => {
  migrator = await connectMigrator();
  a = await seedShop('Pizzeria Doppelname A (erfunden)');
  b = await seedShop('Pizzeria Doppelname B (erfunden)');
  rusticaPizza = await seedOrderableItem(migrator, a.id, a.pizza, { name: 'Rustica' });
  rusticaPasta = await seedOrderableItem(migrator, a.id, a.pasta, { name: 'Rustica' });
  vesuvioA = await seedOrderableItem(migrator, a.id, a.pizza, { name: 'Vesuvio' });
  sized = await seedItem(migrator, a.id, a.pizza, { name: 'Tonnara' });
  await seedVariant(migrator, a.id, sized, { name: 'klein', priceCents: 800 });
  await seedVariant(migrator, a.id, sized, { name: 'groß', priceCents: 1000 });
  await seedOrderableItem(migrator, a.id, a.pasta, { name: 'Tonnara' });
  await seedOrderableItem(migrator, a.id, a.pizza, { name: 'Capri' });
  await seedOrderableItem(migrator, a.id, a.pasta, {
    name: 'Capri',
    archivedAt: '2026-09-01T00:00:00.000Z',
  });
  // Derselbe Name in der anderen Kategorie, aber bei einem anderen Restaurant.
  await seedOrderableItem(migrator, b.id, b.pasta, { name: 'Vesuvio' });
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('checkMenuItem: the name the guest hears', () => {
  it('names the category for a name in two categories, by ID and by name', async () => {
    expect(await check(a, { item_id: rusticaPizza.itemId })).toMatchObject({
      outcome: 'found',
      item_name: 'Pizza Rustica',
    });
    expect(await check(a, { item_id: rusticaPasta.itemId })).toMatchObject({
      outcome: 'found',
      item_name: 'Pasta Rustica',
    });
    expect(await check(a, { query: 'Rustica Pizza' })).toMatchObject({
      outcome: 'found',
      item_id: rusticaPizza.itemId,
      item_name: 'Pizza Rustica',
    });
  });

  it('names it in the question for the size too', async () => {
    expect(await check(a, { item_id: sized })).toMatchObject({
      outcome: 'size_unknown',
      item_name: 'Pizza Tonnara',
    });
  });

  it('keeps the plain name when the other dish is no longer on the menu', async () => {
    expect(await check(a, { query: 'Capri' })).toMatchObject({
      outcome: 'found',
      item_name: 'Capri',
    });
  });

  it('keeps the plain name when only another restaurant has it in a second category', async () => {
    expect(await check(a, { query: 'Vesuvio' })).toMatchObject({
      outcome: 'found',
      item_id: vesuvioA.itemId,
      item_name: 'Vesuvio',
    });
  });
});

describe('saveOrderQuote: the names of the summary', () => {
  it('tells two dishes of one name apart, while the order keeps the names of the menu', async () => {
    const conversation = randomUUID();
    const quote = savedQuote(
      await saveQuote(
        a.id,
        conversation,
        pickupDraft([
          { dish: rusticaPasta, quantity: 2 },
          { dish: vesuvioA },
          { dish: rusticaPizza },
        ]),
        TUESDAY_NOON_BERLIN,
      ),
    );
    expect(quote.lines.map((line) => line.item_name)).toEqual([
      'Pasta Rustica',
      'Vesuvio',
      'Pizza Rustica',
    ]);

    const created = createdFromQuote(
      await orderFromQuote(a.id, quote.quote_id, conversation, TUESDAY_NOON_BERLIN),
    );
    const stored = await runAsTenant(migrator, a.id, () =>
      migrator.query<{ name: string }>(
        'select item_name_snapshot as name from order_items where tenant_id = $1 and order_id = $2 order by 1',
        [a.id, created.order_id],
      ),
    );
    expect(stored.rows.map((row) => row.name)).toEqual(['Rustica', 'Rustica', 'Vesuvio']);
  });
});
