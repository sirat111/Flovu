import { createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import {
  seedCategory,
  seedItem,
  seedMenu,
  seedOption,
  seedOptionVariantPrice,
  seedVariant,
} from '../../db/test/helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// Preis-Einfrieren der Extras (Briefing §5.2 „historische Bestellungen haengen nie an der aktuellen
// Karte"): Nach `createOrder` aendert ein spaeterer Aufpreis an der Karte die bereits eingefrorene
// `options_snapshot`/`line_total`-Position NICHT. Es gibt in dieser Scheibe keinen Options-Pflegebefehl
// (Plan), daher wird der Aufpreis direkt ueber die Eigentuemer-Rolle geaendert — das genuegt, um das
// Einfrieren zu beweisen. ROT aus dem richtigen Grund, solange Schema/Tabellen/Options-Logik fehlen.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };

describe('createOrder — frozen option surcharge survives a later card change', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;
  let optionId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const menuId = await seedMenu(migrator, tenant.id);
    const categoryId = await seedCategory(migrator, tenant.id, menuId);
    itemId = await seedItem(migrator, tenant.id, categoryId, { name: 'Pizza (erfunden)' });
    variantId = await seedVariant(migrator, tenant.id, itemId, { name: 'klein', priceCents: 795 });
    optionId = await seedOption(migrator, tenant.id, itemId, { name: 'extra Zwiebeln (erfunden)' });
    await seedOptionVariantPrice(migrator, tenant.id, {
      itemId,
      optionId,
      variantId,
      surchargeCents: 100,
    });
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function frozen(
    orderId: string,
  ): Promise<{ line: number; snapshot: ReadonlyArray<{ name: string; surcharge_cents: number }> }> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{
        line_total_cents: string;
        options_snapshot: ReadonlyArray<{ name: string; surcharge_cents: number }>;
      }>(
        `select line_total_cents, options_snapshot from order_items where order_id = $1 order by position_no limit 1`,
        [orderId],
      );
      const row = res.rows[0];
      return { line: Number(row?.line_total_cents ?? '-1'), snapshot: row?.options_snapshot ?? [] };
    });
  }

  it('the frozen surcharge stays at order time after the card surcharge changes', async () => {
    const items = [{ item_id: itemId, variant_id: variantId, quantity: 2, option_ids: [optionId] }];
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `frozen-opt-${randomUUID()}`,
          items,
          contact_name: 'Testkunde',
        },
        deps,
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const atOrderTime = await frozen(result.order_id);
    // (795 + 100) × 2 = 1790.
    expect(atOrderTime.line).toBe(1790);
    expect(atOrderTime.snapshot).toEqual([
      { name: 'extra Zwiebeln (erfunden)', surcharge_cents: 100 },
    ]);

    // Aufpreis an der Karte anheben (Eigentuemer-Rolle, unter Tenant-Kontext).
    await runAsTenant(migrator, tenant.id, () =>
      migrator.query(
        `update menu_option_variant_prices set surcharge_cents = 250
           where option_id = $1 and variant_id = $2`,
        [optionId, variantId],
      ),
    );

    // Eingefrorene Position unveraendert — nicht an der aktuellen Karte haengend.
    const afterChange = await frozen(result.order_id);
    expect(afterChange.line).toBe(1790);
    expect(afterChange.snapshot).toEqual([
      { name: 'extra Zwiebeln (erfunden)', surcharge_cents: 100 },
    ]);
  });
});
