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
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
  countOrders,
  seedAlwaysOpen,
} from '@fluvo/db/testing';

// Obergrenzen an der Bestellgrenze (Q35/Q36), NICHT in price.ts:
//  - GERECHNETE Summe <= 1 000 000 Cent (10 000 EUR),
//  - Einzelpreis (eingefroren aus der Variante) <= 100 000 Cent (1 000 EUR).
// Verletzung → `invalid_input`, nichts geschrieben. Die Grenzen Menge <= 99 / <= 50 Positionen sind am
// Schema geprueft (create-order.test.ts); hier zaehlt der aus Menge x eingefrorenem Preis GERECHNETE
// Betrag.

const USER = 'user:0a11ce00-0000-4000-8000-000000000001';
const deps = fixedDeps(TUESDAY_NOON_BERLIN);

describe('createOrder — computed amount and unit-price limits', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let categoryId: string;
  let cheap: { itemId: string; variantId: string };
  let maxUnit: { itemId: string; variantId: string };
  let overUnit: { itemId: string; variantId: string };

  function orderCount(): Promise<number> {
    return countOrders(migrator, tenant.id);
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    await seedAlwaysOpen(migrator, tenant.id);
    ({ categoryId } = await seedMenuTree(migrator, tenant.id));
    // Einzelpreis genau an der Obergrenze (1 000 EUR) — gueltig, auch mit Menge 1.
    maxUnit = await seedOrderableItem(migrator, tenant.id, categoryId, {
      name: 'Grosssteller (erfunden)',
      priceCents: 100_000,
    });
    // Einzelpreis ueber der Obergrenze → invalid_input, egal welche Menge.
    overUnit = await seedOrderableItem(migrator, tenant.id, categoryId, {
      name: 'Zu teuer (erfunden)',
      priceCents: 100_001,
    });
    // Guenstiger Artikel, um die Summengrenze ueber die Menge zu ueberschreiten.
    cheap = await seedOrderableItem(migrator, tenant.id, categoryId, {
      name: 'Guenstig (erfunden)',
      priceCents: 100_000,
    });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function input(itemId: string, variantId: string, quantity: number, key: string) {
    return {
      order_type: 'pickup',
      channel: 'manual',
      actor: USER,
      idempotency_key: key,
      items: [{ item_id: itemId, variant_id: variantId, quantity }],
      contact_name: 'Testkunde',
    } as const;
  }

  it('rejects a unit price above 100 000 cents with invalid_input and writes nothing', async () => {
    const before = await orderCount();
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        input(overUnit.itemId, overUnit.variantId, 1, `overunit-${randomUUID()}`),
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'invalid_input' });
    expect(await orderCount()).toBe(before);
  });

  it('rejects a computed sum above 1 000 000 cents with invalid_input and writes nothing', async () => {
    // 100 000 x 20 = 2 000 000 > 1 000 000 (Menge 20 bleibt unter der Schema-Grenze 99).
    const before = await orderCount();
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(tx, input(cheap.itemId, cheap.variantId, 20, `oversum-${randomUUID()}`), deps),
    );
    expect(result).toEqual({ ok: false, error: 'invalid_input' });
    expect(await orderCount()).toBe(before);
  });

  it('accepts an order exactly at the unit-price limit (control)', async () => {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(tx, input(maxUnit.itemId, maxUnit.variantId, 1, `atlimit-${randomUUID()}`), deps),
    );
    expect(result.ok).toBe(true);
  });
});
