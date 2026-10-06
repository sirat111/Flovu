import {
  archiveMenuItem,
  createMenuItem,
  listMenuForOrdering,
  restoreMenuItem,
  setMenuItemAvailability,
  updateMenuItem,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedCategory, seedItem, seedMenu, seedVariant } from '../../db/test/helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// Mandantentrennung ÜBER DIE KERN-BEFEHLE (nicht nur auf Tabellenebene): Restaurant A darf mit einer
// ID von B nichts ausrichten. Da A unter seinem Tenant-Kontext laeuft, sieht die RLS B's Zeile nicht →
// der Befehl liefert `not_found`, B bleibt unveraendert und es landet KEIN Ereignis in A's Log.
// `listMenuForOrdering` in A enthaelt nichts von B.

type GuardResult =
  | { readonly ok: true; readonly changed: boolean }
  | { readonly ok: false; readonly error: 'forbidden' | 'not_found' | 'invalid_input' };
type CreateResult =
  | { readonly ok: true; readonly itemId: string; readonly variantIds: readonly string[] }
  | {
      readonly ok: false;
      readonly error: 'price_missing' | 'forbidden' | 'invalid_input' | 'not_found';
    };

const OWNER = `user:0a11ce00-0000-4000-8000-000000000001`;

describe('menu commands honour tenant isolation (A cannot touch B)', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let categoryB: string;
  let itemB: string;
  let variantB: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    const menuA = await seedMenu(migrator, tenantA.id);
    await seedCategory(migrator, tenantA.id, menuA);
    const menuB = await seedMenu(migrator, tenantB.id);
    categoryB = await seedCategory(migrator, tenantB.id, menuB, { name: 'Pizza B' });
    itemB = await seedItem(migrator, tenantB.id, categoryB, { name: 'Pizza Salami (B, erfunden)' });
    variantB = await seedVariant(migrator, tenantB.id, itemB, { priceCents: 890 });
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function eventCountInA(): Promise<number> {
    return runAsTenant(migrator, tenantA.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where type like 'menu_item.%'`,
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  async function itemBUnchanged(): Promise<{
    available: boolean;
    archivedAtNull: boolean;
    price: number;
    tax: string;
  }> {
    return runAsTenant(migrator, tenantB.id, async () => {
      const item = await migrator.query<{
        available: boolean;
        archived_at: Date | string | null;
        tax_rate: string;
      }>(`select available, archived_at, tax_rate from menu_items where id = $1`, [itemB]);
      const price = await migrator.query<{ price_cents: string }>(
        `select price_cents from menu_item_variants where id = $1`,
        [variantB],
      );
      const row = item.rows[0];
      if (row === undefined) throw new Error('item B missing (erfunden)');
      return {
        available: row.available,
        archivedAtNull: row.archived_at === null,
        price: Number(price.rows[0]?.price_cents ?? '-1'),
        tax: row.tax_rate,
      };
    });
  }

  it("A's archive/restore/setAvailability/update on B's id all return not_found", async () => {
    const archive = await withTenant<GuardResult>(tenantA.id, (tx) =>
      archiveMenuItem(
        tx,
        { item_id: itemB, role: 'owner', actor: OWNER },
        { now: () => new Date() },
      ),
    );
    const restore = await withTenant<GuardResult>(tenantA.id, (tx) =>
      restoreMenuItem(
        tx,
        { item_id: itemB, role: 'owner', actor: OWNER },
        { now: () => new Date() },
      ),
    );
    const avail = await withTenant<GuardResult>(tenantA.id, (tx) =>
      setMenuItemAvailability(
        tx,
        { item_id: itemB, available: false, role: 'owner', actor: OWNER },
        { now: () => new Date() },
      ),
    );
    const update = await withTenant<GuardResult>(tenantA.id, (tx) =>
      updateMenuItem(
        tx,
        {
          role: 'owner',
          actor: OWNER,
          item_id: itemB,
          variant_prices: [{ variant_id: variantB, price_cents: 1 }],
        },
        { now: () => new Date() },
      ),
    );
    for (const result of [archive, restore, avail, update]) {
      expect(result).toEqual({ ok: false, error: 'not_found' });
    }
  });

  it("A creating an item in B's category returns not_found, writes no record and no event", async () => {
    const result = await withTenant<CreateResult>(tenantA.id, (tx) =>
      createMenuItem(
        tx,
        {
          role: 'owner',
          actor: OWNER,
          category_id: categoryB,
          name: 'Schmuggelware (erfunden)',
          tax_rate: 'standard',
          variants: [{ name: 'klein', price_cents: 500 }],
        },
        { now: () => new Date(), newId: () => '11111111-1111-4111-8111-111111111111' },
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
    const countInA = await runAsTenant(migrator, tenantA.id, async () => {
      const res = await migrator.query<{ n: string }>(`select count(*)::text as n from menu_items`);
      return Number(res.rows[0]?.n ?? '0');
    });
    expect(countInA).toBe(0);
    expect(await eventCountInA()).toBe(0);
  });

  it('B is unchanged and A wrote no menu event', async () => {
    const b = await itemBUnchanged();
    expect(b).toEqual({ available: true, archivedAtNull: true, price: 890, tax: 'standard' });
    expect(await eventCountInA()).toBe(0);
  });

  it("A's ordering read contains nothing of B", async () => {
    const ids = await withTenant<ReadonlyArray<{ id: string }>>(tenantA.id, (tx) =>
      listMenuForOrdering(tx),
    ).then((items) => items.map((i) => i.id));
    expect(ids).not.toContain(itemB);
    expect(ids).toHaveLength(0);
  });
});
