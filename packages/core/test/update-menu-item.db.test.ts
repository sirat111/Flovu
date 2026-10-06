import { updateMenuItem } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedCategory, seedItem, seedMenu, seedVariant } from '../../db/test/helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// Kern-Befehl `updateMenuItem` (AP-018, FA-12-T1/T11/T12/T13). Nur der Inhaber darf Preis je Variante,
// Steuersatz und Allergene aendern (Guard change_price/change_tax_rate/change_allergens). Je TATSÄCHLICHER
// Aenderung genau ein Ereignis (`menu_item.price_changed` {item_id, variant_id, from, to},
// `.tax_rate_changed`, `.allergens_changed`); ohne echte Aenderung kein Ereignis. Unbekannt/fremd →
// `not_found`; ungueltig (negativer Preis) → `invalid_input`; Annahme → `forbidden`. Nichts geschrieben,
// wenn der Befehl scheitert.

type UpdateResult =
  | { readonly ok: true; readonly changed: boolean }
  | { readonly ok: false; readonly error: 'forbidden' | 'not_found' | 'invalid_input' };

const OWNER_ID = '0a11ce00-0000-4000-8000-000000000001';
const ANNAHME_ID = '0a22ce00-0000-4000-8000-000000000002';
const ownerActor = `user:${OWNER_ID}`;
const annahmeActor = `user:${ANNAHME_ID}`;
const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW };

describe('updateMenuItem (core command, real PostgreSQL)', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let categoryId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const menuId = await seedMenu(migrator, tenant.id);
    categoryId = await seedCategory(migrator, tenant.id, menuId);
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function seedItemWithVariant(opts?: {
    taxRate?: 'standard' | 'reduced';
    allergens?: readonly string[];
    price?: number;
  }): Promise<{ itemId: string; variantId: string }> {
    const itemId = await seedItem(migrator, tenant.id, categoryId, {
      ...(opts?.taxRate !== undefined ? { taxRate: opts.taxRate } : {}),
      ...(opts?.allergens !== undefined ? { allergens: opts.allergens } : {}),
    });
    const variantId = await seedVariant(migrator, tenant.id, itemId, {
      priceCents: opts?.price ?? 790,
    });
    return { itemId, variantId };
  }

  async function readItem(
    itemId: string,
  ): Promise<{ tax_rate: string; allergens: unknown } | undefined> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ tax_rate: string; allergens: unknown }>(
        `select tax_rate, allergens from menu_items where id = $1`,
        [itemId],
      );
      return res.rows[0];
    });
  }

  async function readPrice(variantId: string): Promise<number | undefined> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ price_cents: string }>(
        `select price_cents from menu_item_variants where id = $1`,
        [variantId],
      );
      const raw = res.rows[0]?.price_cents;
      return raw === undefined ? undefined : Number(raw);
    });
  }

  async function latestEvent(
    type: string,
    itemId: string,
  ): Promise<Record<string, unknown> | undefined> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ payload: Record<string, unknown> | null }>(
        `select payload from order_events where type = $1 and payload->>'item_id' = $2 order by occurred_at desc, id desc limit 1`,
        [type, itemId],
      );
      return res.rows[0]?.payload ?? undefined;
    });
  }

  async function countEvents(type: string, itemId: string): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where type = $1 and payload->>'item_id' = $2`,
        [type, itemId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  it('FA-12-T1: owner changes a variant price → price_changed {variant_id, from, to}', async () => {
    const { itemId, variantId } = await seedItemWithVariant({ price: 790 });
    const result = await withTenant<UpdateResult>(tenant.id, (tx) =>
      updateMenuItem(
        tx,
        {
          role: 'owner',
          actor: ownerActor,
          item_id: itemId,
          variant_prices: [{ variant_id: variantId, price_cents: 850 }],
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: true, changed: true });
    expect(await readPrice(variantId)).toBe(850);
    const payload = await latestEvent('menu_item.price_changed', itemId);
    expect(payload?.['variant_id']).toBe(variantId);
    expect(payload?.['from']).toBe(790);
    expect(payload?.['to']).toBe(850);
  });

  it('FA-12-T12: owner changes the tax rate → tax_rate_changed {from, to}', async () => {
    const { itemId } = await seedItemWithVariant({ taxRate: 'standard' });
    const result = await withTenant<UpdateResult>(tenant.id, (tx) =>
      updateMenuItem(
        tx,
        { role: 'owner', actor: ownerActor, item_id: itemId, tax_rate: 'reduced' },
        deps,
      ),
    );
    expect(result).toEqual({ ok: true, changed: true });
    expect((await readItem(itemId))?.tax_rate).toBe('reduced');
    const payload = await latestEvent('menu_item.tax_rate_changed', itemId);
    expect(payload?.['from']).toBe('standard');
    expect(payload?.['to']).toBe('reduced');
  });

  it('FA-12-T11: owner changes allergens → allergens_changed {from, to}', async () => {
    const { itemId } = await seedItemWithVariant({ allergens: [] });
    const result = await withTenant<UpdateResult>(tenant.id, (tx) =>
      updateMenuItem(
        tx,
        { role: 'owner', actor: ownerActor, item_id: itemId, allergens: ['gluten', 'milk'] },
        deps,
      ),
    );
    expect(result).toEqual({ ok: true, changed: true });
    expect((await readItem(itemId))?.allergens).toEqual(['gluten', 'milk']);
    const payload = await latestEvent('menu_item.allergens_changed', itemId);
    expect(payload?.['from']).toEqual([]);
    expect(payload?.['to']).toEqual(['gluten', 'milk']);
  });

  it('FA-12-T13: annahme may not change price/tax/allergens → forbidden, no change, no event', async () => {
    const { itemId, variantId } = await seedItemWithVariant({ price: 790 });
    const result = await withTenant<UpdateResult>(tenant.id, (tx) =>
      updateMenuItem(
        tx,
        {
          role: 'annahme',
          actor: annahmeActor,
          item_id: itemId,
          variant_prices: [{ variant_id: variantId, price_cents: 999 }],
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'forbidden' });
    expect(await readPrice(variantId)).toBe(790);
    expect(await countEvents('menu_item.price_changed', itemId)).toBe(0);
  });

  it('an unknown item id returns not_found and writes no event', async () => {
    const unknownId = randomUUID();
    const result = await withTenant<UpdateResult>(tenant.id, (tx) =>
      updateMenuItem(
        tx,
        { role: 'owner', actor: ownerActor, item_id: unknownId, tax_rate: 'reduced' },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await countEvents('menu_item.tax_rate_changed', unknownId)).toBe(0);
  });

  it('a negative price is rejected with invalid_input and nothing is written', async () => {
    const { itemId, variantId } = await seedItemWithVariant({ price: 790 });
    const result = await withTenant<UpdateResult>(tenant.id, (tx) =>
      updateMenuItem(
        tx,
        {
          role: 'owner',
          actor: ownerActor,
          item_id: itemId,
          variant_prices: [{ variant_id: variantId, price_cents: -1 }],
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'invalid_input' });
    expect(await readPrice(variantId)).toBe(790);
    expect(await countEvents('menu_item.price_changed', itemId)).toBe(0);
  });

  it('allergens compared as a set: same members in different order is ineffective (changed:false)', async () => {
    const { itemId } = await seedItemWithVariant({ allergens: ['gluten', 'milk'] });
    const result = await withTenant<UpdateResult>(tenant.id, (tx) =>
      updateMenuItem(
        tx,
        { role: 'owner', actor: ownerActor, item_id: itemId, allergens: ['milk', 'gluten'] },
        deps,
      ),
    );
    expect(result).toEqual({ ok: true, changed: false });
    expect(await countEvents('menu_item.allergens_changed', itemId)).toBe(0);
  });

  it('setting the tax rate to the current value is ineffective (changed:false, no event)', async () => {
    const { itemId } = await seedItemWithVariant({ taxRate: 'standard' });
    const result = await withTenant<UpdateResult>(tenant.id, (tx) =>
      updateMenuItem(
        tx,
        { role: 'owner', actor: ownerActor, item_id: itemId, tax_rate: 'standard' },
        deps,
      ),
    );
    expect(result).toEqual({ ok: true, changed: false });
    expect(await countEvents('menu_item.tax_rate_changed', itemId)).toBe(0);
  });
});
