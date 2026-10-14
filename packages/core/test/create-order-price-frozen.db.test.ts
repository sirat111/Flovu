import { createOrder, updateMenuItem } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// Preis-Einfrieren (Plan, fluvo-core-domain „historische Bestellungen haengen nie an der aktuellen
// Karte"): Nach `createOrder` aendert eine Preisaenderung an der Karte die bereits eingefrorene
// `order_items`-Position NICHT. Geprueft ueber den echten Karten-Befehl `updateMenuItem` (AP-018).
// Rot aus dem richtigen Grund, solange `createOrder`/die Bestell-Tabellen fehlen (Phase 3).

type GuardResult =
  | { readonly ok: true; readonly changed: boolean }
  | { readonly ok: false; readonly error: 'forbidden' | 'not_found' | 'invalid_input' };

const OWNER = 'user:0a11ce00-0000-4000-8000-000000000001';
const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };

describe('createOrder — frozen prices survive a later menu price change', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 795,
    }));
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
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
        { now: () => FIXED_NOW },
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
