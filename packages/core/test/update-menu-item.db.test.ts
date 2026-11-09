import { updateMenuItem } from '@fluvo/core';
import type { UpdateMenuItemInput } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedCategory,
  seedItem,
  seedMenu,
  seedVariant,
  seedTenant,
  type SeededTenant,
} from '@fluvo/db/testing';

// Kern-Befehl `updateMenuItem` (FA-12-T1/T13): nur der Preis je Groesse, nur der Inhaber. Je TATSÄCHLICHER Aenderung
// genau ein Ereignis (`menu_item.price_changed` {item_id, variant_id, from, to}); ohne echte Aenderung keins.
// Steuersatz und Allergene gehen hier nicht: Ihr einziger Schreibweg ist `changeMenuItemLegal` mit bestaetigter
// Warnung (FA-12-T11/T12). Unbekannt/fremd → `not_found`; ungueltig → `invalid_input`; Annahme → `forbidden`.
// Nichts geschrieben, wenn der Befehl scheitert.

type UpdateResult =
  | { readonly ok: true; readonly changed: boolean }
  | { readonly ok: false; readonly error: 'forbidden' | 'not_found' | 'invalid_input' };

const OWNER_ID = '0a11ce00-0000-4000-8000-000000000001';
const ANNAHME_ID = '0a22ce00-0000-4000-8000-000000000002';
const ownerActor = `user:${OWNER_ID}`;
const annahmeActor = `user:${ANNAHME_ID}`;
const deps = { now: () => TUESDAY_NOON_BERLIN };

describe('updateMenuItem (core command, real PostgreSQL)', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let categoryId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    const menuId = await seedMenu(migrator, tenant.id);
    categoryId = await seedCategory(migrator, tenant.id, menuId);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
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
        {
          role: 'owner',
          actor: ownerActor,
          item_id: unknownId,
          variant_prices: [{ variant_id: randomUUID(), price_cents: 850 }],
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await countEvents('menu_item.price_changed', unknownId)).toBe(0);
  });

  it.each([
    ['a tax rate', { tax_rate: 'reduced' }],
    ['allergens', { allergens: ['gluten'] }],
  ])('rejects %s without the warning as invalid_input and writes nothing', async (_l, field) => {
    const { itemId, variantId } = await seedItemWithVariant({ price: 790, allergens: [] });
    // Bewusst an der Typpruefung vorbei: So kaeme ein Aufrufer ohne Warnung, der Kern lehnt selbst ab.
    const unconfirmed = {
      role: 'owner',
      actor: ownerActor,
      item_id: itemId,
      variant_prices: [{ variant_id: variantId, price_cents: 850 }],
      ...field,
    } as unknown as UpdateMenuItemInput;
    const result = await withTenant<UpdateResult>(tenant.id, (tx) =>
      updateMenuItem(tx, unconfirmed, deps),
    );
    expect(result).toEqual({ ok: false, error: 'invalid_input' });
    expect(await readPrice(variantId)).toBe(790);
    expect(await countEvents('menu_item.tax_rate_changed', itemId)).toBe(0);
    expect(await countEvents('menu_item.allergens_changed', itemId)).toBe(0);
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
});
