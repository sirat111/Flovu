import { createOrder, updateMenuItem } from '@fluvo/core';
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
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
  seedAlwaysOpen,
} from '@fluvo/db/testing';

// Preis-Einfrieren (fluvo-core-domain „historische Bestellungen haengen nie an der aktuellen
// Karte"): Nach `createOrder` aendert eine Preisaenderung an der Karte die bereits eingefrorene
// `order_items`-Position NICHT. Geprueft ueber den echten Karten-Befehl `updateMenuItem`.

type GuardResult =
  | { readonly ok: true; readonly changed: boolean }
  | { readonly ok: false; readonly error: 'forbidden' | 'not_found' | 'invalid_input' };

const OWNER = 'user:0a11ce00-0000-4000-8000-000000000001';
const deps = fixedDeps(TUESDAY_NOON_BERLIN);

describe('createOrder — frozen prices survive a later menu price change', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 795,
    }));
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function frozenPriceAndTotal(
    orderId: string,
  ): Promise<{ unit: number; line: number; total: number }> {
    return runAsTenant(migrator, tenant.id, async () => {
      const item = await migrator.query<{ unit_price_cents: string; line_total_cents: string }>(
        `select unit_price_cents, line_total_cents from order_items where order_id = $1 order by position_no limit 1`,
        [orderId],
      );
      const order = await migrator.query<{ total_cents: string }>(
        `select total_cents from orders where id = $1`,
        [orderId],
      );
      return {
        unit: Number(item.rows[0]?.unit_price_cents ?? '-1'),
        line: Number(item.rows[0]?.line_total_cents ?? '-1'),
        total: Number(order.rows[0]?.total_cents ?? '-1'),
      };
    });
  }

  it('the frozen unit price stays at the price at order time after the menu changes', async () => {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `frozen-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 2 }],
          contact_name: 'Testkunde',
        },
        deps,
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const atOrderTime = await frozenPriceAndTotal(result.order_id);
    expect(atOrderTime.unit).toBe(795);
    expect(atOrderTime.line).toBe(1590);

    // Karte aendern: Preis der Variante auf 950 anheben (echter Kern-Befehl, Inhaber).
    const update = await withTenant<GuardResult>(tenant.id, (tx) =>
      updateMenuItem(
        tx,
        {
          role: 'owner',
          actor: OWNER,
          item_id: itemId,
          variant_prices: [{ variant_id: variantId, price_cents: 950 }],
        },
        { now: () => TUESDAY_NOON_BERLIN },
      ),
    );
    expect(update).toEqual({ ok: true, changed: true });

    // Eingefrorene Position unveraendert — nicht an der aktuellen Karte haengend.
    const afterChange = await frozenPriceAndTotal(result.order_id);
    expect(afterChange.unit).toBe(795);
    expect(afterChange.line).toBe(1590);
    expect(afterChange.total).toBe(1590);
  });
});
