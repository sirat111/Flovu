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
  seedCategory,
  seedItem,
  seedMenu,
  seedOption,
  seedOptionVariantPrice,
  seedVariant,
  seedTenant,
  type SeededTenant,
  seedAlwaysOpen,
} from '@fluvo/db/testing';

// Typisierte Ablehnungen bei Extras: In JEDEM Fall wird NICHTS geschrieben.
//  - unbekannte Option / Option eines anderen Artikels / archivierte Option → `not_found`
//    (RLS/Bindung: fremd/artikelfremd == unbekannt, kein Hinweis auf Existenz);
//  - Option ohne Aufpreissatz fuer die gewaehlte Groesse → `price_missing` (kein stilles 0 EUR, Q1).
// Uhr/ID hereingereicht.

const USER = 'user:0a11ce00-0000-4000-8000-000000000001';
const deps = fixedDeps(TUESDAY_NOON_BERLIN);

describe('createOrder — option rejections write nothing', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;
  let pricedOption: string;
  let archivedOption: string;
  let unpricedOption: string;
  let foreignItemOption: string;

  async function countOrders(): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(`select count(*)::text as n from orders`);
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    await seedAlwaysOpen(migrator, tenant.id);
    const menuId = await seedMenu(migrator, tenant.id);
    const categoryId = await seedCategory(migrator, tenant.id, menuId);
    itemId = await seedItem(migrator, tenant.id, categoryId, { name: 'Pizza (erfunden)' });
    variantId = await seedVariant(migrator, tenant.id, itemId, { name: 'klein', priceCents: 795 });

    pricedOption = await seedOption(migrator, tenant.id, itemId, {
      name: 'extra Zwiebeln (erfunden)',
    });
    await seedOptionVariantPrice(migrator, tenant.id, {
      itemId,
      optionId: pricedOption,
      variantId,
      surchargeCents: 100,
    });

    // Archivierte Option (entfernt = archiviert) — in der Leseabfrage herausgefiltert → not_found.
    archivedOption = await seedOption(migrator, tenant.id, itemId, {
      name: 'extra Archiviert (erfunden)',
      archivedAt: TUESDAY_NOON_BERLIN.toISOString(),
    });
    await seedOptionVariantPrice(migrator, tenant.id, {
      itemId,
      optionId: archivedOption,
      variantId,
      surchargeCents: 100,
    });

    // Option OHNE Aufpreissatz fuer die gewaehlte Groesse → price_missing.
    unpricedOption = await seedOption(migrator, tenant.id, itemId, {
      name: 'extra OhnePreis (erfunden)',
    });

    // Option eines ANDEREN Artikels desselben Tenants (artikelfremd) → not_found.
    const otherItem = await seedItem(migrator, tenant.id, categoryId, { name: 'Salat (erfunden)' });
    await seedVariant(migrator, tenant.id, otherItem, { name: 'Standard', priceCents: 650 });
    foreignItemOption = await seedOption(migrator, tenant.id, otherItem, {
      name: 'extra Dressing (erfunden)',
    });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function order(optionIds: readonly string[]): Promise<CreateOrderResult> {
    const items = [{ item_id: itemId, variant_id: variantId, quantity: 1, option_ids: optionIds }];
    return withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: USER,
          idempotency_key: `rej-${randomUUID()}`,
          items,
          contact_name: 'Testkunde',
        },
        deps,
      ),
    );
  }

  it('an unknown option_id yields not_found and writes nothing', async () => {
    const before = await countOrders();
    expect(await order([randomUUID()])).toEqual({ ok: false, error: 'not_found' });
    expect(await countOrders()).toBe(before);
  });

  it('an option from another item yields not_found and writes nothing', async () => {
    const before = await countOrders();
    expect(await order([foreignItemOption])).toEqual({ ok: false, error: 'not_found' });
    expect(await countOrders()).toBe(before);
  });

  it('an archived option yields not_found and writes nothing', async () => {
    const before = await countOrders();
    expect(await order([archivedOption])).toEqual({ ok: false, error: 'not_found' });
    expect(await countOrders()).toBe(before);
  });

  it('an option without a surcharge for the chosen size yields price_missing and writes nothing', async () => {
    const before = await countOrders();
    expect(await order([unpricedOption])).toEqual({ ok: false, error: 'price_missing' });
    expect(await countOrders()).toBe(before);
  });

  // Eine unbekannte UND eine preislose Option gemeinsam →
  // `not_found` gewinnt (die Trefferzahl stimmt schon nicht), BEVOR `price_missing` geprueft wird —
  // so verraet die Antwort nicht, dass die preislose Option existiert (kein Existenzhinweis).
  it('an unknown AND a priceless option together yield not_found (no existence hint), writing nothing', async () => {
    const before = await countOrders();
    expect(await order([randomUUID(), unpricedOption])).toEqual({ ok: false, error: 'not_found' });
    expect(await countOrders()).toBe(before);
  });

  it('a valid priced option still succeeds (control, not a rejection)', async () => {
    const result = await order([pricedOption]);
    expect(result.ok).toBe(true);
  });
});
