import { createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedItem,
  seedMenuTree,
  seedTenant,
  seedVariant,
  type SeededTenant,
  seedAlwaysOpen,
} from '@fluvo/db/testing';

// Die Artikelnummer (`menu_items.item_number`) wird bei `createOrder` in die Position eingefroren
// (`order_items.item_number_snapshot`), genau wie Name und Preis. Danach haengt sie nie mehr an der
// Karte: eine spaetere Aenderung der Nummer laesst die gespeicherte Position unberuehrt. Artikel ohne
// Nummer → NULL.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const USER = 'user:0a11ce00-0000-4000-8000-000000000001';

describe('createOrder — freezes the article number into the order position', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let categoryId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    await seedAlwaysOpen(migrator, tenant.id);
    ({ categoryId } = await seedMenuTree(migrator, tenant.id));
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Bestellbarer Artikel mit (optionaler) Artikelnummer — seedOrderableItem traegt keine Nummer.
  async function seedNumberedItem(
    name: string,
    itemNumber?: string,
  ): Promise<{ itemId: string; variantId: string }> {
    const itemId = await seedItem(migrator, tenant.id, categoryId, {
      name,
      ...(itemNumber !== undefined ? { itemNumber } : {}),
    });
    const variantId = await seedVariant(migrator, tenant.id, itemId, { priceCents: 795 });
    return { itemId, variantId };
  }

  async function frozenNumbers(orderId: string): Promise<readonly (string | null)[]> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ item_number_snapshot: string | null }>(
        `select item_number_snapshot from order_items where order_id = $1 order by position_no`,
        [orderId],
      );
      return res.rows.map((r) => r.item_number_snapshot);
    });
  }

  async function order(itemId: string, variantId: string): Promise<CreateOrderResult> {
    return withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          contact_name: 'Testkunde (erfunden)',
          channel: 'manual',
          actor: USER,
          idempotency_key: `itemno-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
  }

  it('stores the menu item number as item_number_snapshot', async () => {
    const { itemId, variantId } = await seedNumberedItem('Pizza Salami (erfunden)', '23a');
    const result = await order(itemId, variantId);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(await frozenNumbers(result.order_id)).toEqual(['23a']);
  });

  it('a later change to the menu item number does not change the stored order line', async () => {
    const { itemId, variantId } = await seedNumberedItem('Pizza Funghi (erfunden)', '23b');
    const result = await order(itemId, variantId);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(await frozenNumbers(result.order_id)).toEqual(['23b']);

    // Nummer an der Karte aendern — die eingefrorene Position bleibt gleich.
    await runAsTenant(migrator, tenant.id, async () => {
      await migrator.query(`update menu_items set item_number = $2 where id = $1`, [itemId, '99x']);
    });
    expect(await frozenNumbers(result.order_id)).toEqual(['23b']);
  });

  it('stores NULL for a menu item without a number', async () => {
    const { itemId, variantId } = await seedNumberedItem('Tagesgericht ohne Nummer (erfunden)');
    const result = await order(itemId, variantId);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(await frozenNumbers(result.order_id)).toEqual([null]);
  });
});
