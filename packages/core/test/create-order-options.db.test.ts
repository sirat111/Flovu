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

// FA-01-T22: „kleine Pizza mit extra Zwiebeln". `createOrder` loest den Aufpreis der GEWAEHLTEN Groesse
// auf (klein ≠ gross), friert ihn in `order_items.options_snapshot` ({name, surcharge_cents}) ein und
// rechnet `line_total = (unit_price + Σ surcharge) × quantity`, Steuer auf den Zeilenbetrag mit dem Satz
// des Artikels. Uhr/ID hereingereicht; `withTenant` ruft der Aufrufer. ROT aus dem richtigen Grund,
// solange Schema (`option_ids`)/Tabellen/Options-Logik fehlen (Phase 3).

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };

interface ItemRow {
  readonly variant_name_snapshot: string | null;
  readonly unit_price_cents: string | number;
  readonly tax_cents: string | number | null;
  readonly line_total_cents: string | number;
  readonly options_snapshot: ReadonlyArray<{ name: string; surcharge_cents: number }>;
}

describe('createOrder — options (FA-01-T22: surcharge of the chosen size, frozen)', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let itemId: string;
  let variantSmall: string;
  let variantLarge: string;
  let optionId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const menuId = await seedMenu(migrator, tenant.id);
    const categoryId = await seedCategory(migrator, tenant.id, menuId);
    itemId = await seedItem(migrator, tenant.id, categoryId, {
      name: 'Pizza (erfunden)',
      taxRate: 'standard',
    });
    variantSmall = await seedVariant(migrator, tenant.id, itemId, {
      name: 'klein',
      priceCents: 795,
    });
    variantLarge = await seedVariant(migrator, tenant.id, itemId, {
      name: 'gross',
      priceCents: 1195,
    });
    optionId = await seedOption(migrator, tenant.id, itemId, { name: 'extra Zwiebeln (erfunden)' });
    // Aufpreis je Groesse UNTERSCHIEDLICH: klein 100, gross 150 — der Test beweist, dass die gewaehlte
    // Groesse den Satz bestimmt.
    await seedOptionVariantPrice(migrator, tenant.id, {
      itemId,
      optionId,
      variantId: variantSmall,
      surchargeCents: 100,
    });
    await seedOptionVariantPrice(migrator, tenant.id, {
      itemId,
      optionId,
      variantId: variantLarge,
      surchargeCents: 150,
    });
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function itemRow(orderId: string): Promise<ItemRow | undefined> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<ItemRow>(
        `select variant_name_snapshot, unit_price_cents, tax_cents, line_total_cents, options_snapshot
           from order_items where order_id = $1 order by position_no limit 1`,
        [orderId],
      );
      return res.rows[0];
    });
  }
  async function orderTotals(
    orderId: string,
  ): Promise<{ subtotal: number; total: number } | undefined> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ subtotal_cents: string; total_cents: string }>(
        `select subtotal_cents, total_cents from orders where id = $1`,
        [orderId],
      );
      const row = res.rows[0];
      return row === undefined
        ? undefined
        : { subtotal: Number(row.subtotal_cents), total: Number(row.total_cents) };
    });
  }

  it('creates a received order with the small-size surcharge in line_total and a frozen snapshot', async () => {
    // option_ids wird ueber eine Variable gereicht (strukturelle Zuweisung) — das Schema nimmt es erst
    // in Phase 3 an; bis dahin lehnt createOrder mit invalid_input ab (rot).
    const items = [
      { item_id: itemId, variant_id: variantSmall, quantity: 2, option_ids: [optionId] },
    ];
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `opt-${randomUUID()}`,
          items,
          contact_name: 'Testkunde',
        },
        deps,
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const row = await itemRow(result.order_id);
    expect(row).toBeDefined();
    expect(row?.variant_name_snapshot).toBe('klein');
    expect(Number(row?.unit_price_cents)).toBe(795);
    // line_total = (795 + 100) × 2 = 1790 — mit dem Aufpreis der KLEINEN Groesse, nicht der grossen.
    expect(Number(row?.line_total_cents)).toBe(1790);
    expect(Number(row?.tax_cents)).toBe(includedTax(1790, 'standard'));
    // Snapshot eingefroren, genau das gewaehlte Extra mit dem aufgeloesten Satz.
    expect(row?.options_snapshot).toEqual([
      { name: 'extra Zwiebeln (erfunden)', surcharge_cents: 100 },
    ]);

    const totals = await orderTotals(result.order_id);
    expect(totals?.subtotal).toBe(1790);
    expect(totals?.total).toBe(1790);
  });
});
