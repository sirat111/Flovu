import { createOrder, includedTax } from '@fluvo/core';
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

// Variantenloser Artikel (Runde 55): ein Getraenk ohne Groesse hat GENAU EINE Standardvariante, und ein
// bepreistes Extra haengt auch hier an einer Variante (der Standardvariante). `createOrder` loest den
// Aufpreis ueber die Standardvariante auf, ohne Sonderfall. ROT aus dem richtigen Grund, solange
// Schema/Tabellen/Options-Logik fehlen (Phase 3).

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };

interface ItemRow {
  readonly unit_price_cents: string | number;
  readonly tax_cents: string | number | null;
  readonly line_total_cents: string | number;
  readonly options_snapshot: ReadonlyArray<{ name: string; surcharge_cents: number }>;
}

describe('createOrder — options on a variantless item (standard variant)', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let itemId: string;
  let standardVariant: string;
  let optionId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const menuId = await seedMenu(migrator, tenant.id);
    const categoryId = await seedCategory(migrator, tenant.id, menuId);
    itemId = await seedItem(migrator, tenant.id, categoryId, {
      name: 'Cola (erfunden)',
      taxRate: 'standard',
    });
    // Genau eine (Standard-)Variante — der Artikel hat keine Groesse.
    standardVariant = await seedVariant(migrator, tenant.id, itemId, {
      name: 'Standard',
      priceCents: 300,
    });
    optionId = await seedOption(migrator, tenant.id, itemId, { name: 'extra Eis (erfunden)' });
    await seedOptionVariantPrice(migrator, tenant.id, {
      itemId,
      optionId,
      variantId: standardVariant,
      surchargeCents: 50,
    });
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function itemRow(orderId: string): Promise<ItemRow | undefined> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<ItemRow>(
        `select unit_price_cents, tax_cents, line_total_cents, options_snapshot
           from order_items where order_id = $1 order by position_no limit 1`,
        [orderId],
      );
      return res.rows[0];
    });
  }

  it('resolves the surcharge via the standard variant and freezes it', async () => {
    const items = [
      { item_id: itemId, variant_id: standardVariant, quantity: 1, option_ids: [optionId] },
    ];
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `std-${randomUUID()}`,
          items,
          contact_name: 'Testkunde',
        },
        deps,
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const row = await itemRow(result.order_id);
    expect(Number(row?.unit_price_cents)).toBe(300);
    // (300 + 50) × 1 = 350.
    expect(Number(row?.line_total_cents)).toBe(350);
    expect(Number(row?.tax_cents)).toBe(includedTax(350, 'standard'));
    expect(row?.options_snapshot).toEqual([{ name: 'extra Eis (erfunden)', surcharge_cents: 50 }]);
  });
});
