import { randomBytes, randomUUID } from 'node:crypto';
import { previewOrder, readOrderingMenu } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import type { OrderingMenu, OrderingMenuItem } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runSeed, type SeedDeps, type SeedSummary } from '../seed/run-seed.js';

// Testdaten für „Ohne“ (ADR 0049): Solange die Pflege-Seite des Inhabers fehlt, stehen Zutaten und Ausgleich hier.
// „23 ohne Champignons, dafür Zwiebeln“ geht bei „klein“ auf, bei „groß“ bleibt ein Rest; die Margherita hat
// keine Zutaten, damit auch das vorführbar bleibt. Jeder Lauf legt einen eigenen Tenant an.

const CLOCK = new Date('2026-10-13T10:00:00.000Z');
const deps: SeedDeps = {
  now: () => CLOCK,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

function itemOf(menu: OrderingMenu, number: string): OrderingMenuItem {
  const item = menu.categories.flatMap((c) => c.items).find((i) => i.item_number === number);
  if (item === undefined) throw new Error(`Testdaten: Artikel ${number} fehlt`);
  return item;
}

describe('seed: ingredients to leave out', () => {
  let migrator: DbClient;
  let seeded: SeedSummary;
  let menu: OrderingMenu;

  beforeAll(async () => {
    migrator = await connectMigrator();
    seeded = await runSeed(migrator, deps);
    menu = await withTenant(seeded.tenantId, (tx) => readOrderingMenu(tx));
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('lists ingredients for the Funghi, with and without a credit', () => {
    const funghi = itemOf(menu, '23');
    expect(funghi.ingredients.map((i) => [i.name, i.credit_cents])).toEqual([
      ['Tomatensoße', 0],
      ['Käse', 0],
      ['Champignons', 50],
    ]);
  });

  it('keeps a dish without ingredients', () => {
    expect(itemOf(menu, '1').ingredients).toEqual([]);
  });

  async function pieceTotal(variantName: string): Promise<number | undefined> {
    const funghi = itemOf(menu, '23');
    const variant = funghi.variants.find((v) => v.name === variantName);
    const onions = funghi.options.find((o) => o.name === 'Zwiebeln');
    const mushrooms = funghi.ingredients.find((i) => i.name === 'Champignons');
    if (variant === undefined || onions === undefined || mushrooms === undefined) {
      throw new Error('Testdaten: Funghi unvollständig');
    }
    const preview = await withTenant(seeded.tenantId, (tx) =>
      previewOrder(
        tx,
        {
          order_type: 'pickup',
          items: [
            {
              item_id: funghi.id,
              variant_id: variant.id,
              quantity: 1,
              option_ids: [onions.id],
              removed_ingredient_ids: [mushrooms.id],
            },
          ],
        },
        CLOCK,
      ),
    );
    const { goods } = preview.quote;
    return goods.ok ? goods.lines[0]?.piece_total_cents : undefined;
  }

  it('offsets onions for mushrooms exactly on the small size', async () => {
    expect(await pieceTotal('klein')).toBe(850);
  });

  it('leaves a rest on the large size, whose onions cost more', async () => {
    expect(await pieceTotal('groß')).toBe(1150 + 80 - 50);
  });
});
