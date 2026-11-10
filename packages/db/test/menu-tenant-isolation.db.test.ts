import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, connectApp, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import {
  seedCategory,
  seedCategorySize,
  seedItem,
  seedMenu,
  seedVariant,
} from './helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Zwei-Tenant-Test je Karten-Tabelle (Pflicht, Skill fluvo-multi-tenant) gegen echtes
// PostgreSQL als `fluvo_app`: A sieht nie Daten von B — Lesen UND Schreiben. Zusaetzlich schuetzt
// der zusammengesetzte Fremdschluessel `(tenant_id, category_id)`, dass ein Artikel nie auf die
// Kategorie eines FREMDEN Tenants zeigen kann.

interface SeededMenuTree {
  readonly menuId: string;
  readonly categoryId: string;
  readonly itemId: string;
  readonly variantId: string;
  readonly sizeId: string;
}

const TABLES = [
  'menus',
  'menu_categories',
  'menu_category_sizes',
  'menu_items',
  'menu_item_variants',
] as const;

describe('menu tenant isolation via RLS (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let treeA: SeededMenuTree;
  let treeB: SeededMenuTree;

  async function seedTree(tenantId: string): Promise<SeededMenuTree> {
    const menuId = await seedMenu(migrator, tenantId);
    const categoryId = await seedCategory(migrator, tenantId, menuId);
    const itemId = await seedItem(migrator, tenantId, categoryId);
    const sizeId = await seedCategorySize(migrator, tenantId, categoryId, { name: 'klein' });
    const variantId = await seedVariant(migrator, tenantId, itemId, { name: 'klein' });
    return { menuId, categoryId, itemId, variantId, sizeId };
  }

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    treeA = await seedTree(tenantA.id);
    treeB = await seedTree(tenantB.id);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it.each(TABLES)('tenant A reads only its own rows of %s, never B', async (table) => {
    const tenantIds = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query<{ tenant_id: string }>(`select tenant_id from ${table}`);
      return res.rows.map((r) => r.tenant_id);
    });
    expect(new Set(tenantIds)).toEqual(new Set([tenantA.id]));
    expect(tenantIds).not.toContain(tenantB.id);
  });

  it('denies inserting a menu_items row for tenant B while acting as A (WITH CHECK, 42501)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into menu_items (tenant_id, category_id, name, tax_rate, allergens, available)
           values ($1, $2, 'Schmuggel (erfunden)', 'standard', '[]'::jsonb, true)`,
          [tenantB.id, treeB.categoryId],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it("updating tenant B's item while acting as A affects 0 rows and changes nothing", async () => {
    const affected = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query(
        `update menu_items set name = 'hacked (erfunden)' where id = $1`,
        [treeB.itemId],
      );
      return res.rowCount;
    });
    expect(affected).toBe(0);
    const nameOfB = await runAsTenant(migrator, tenantB.id, async () => {
      const res = await migrator.query<{ name: string }>(
        `select name from menu_items where id = $1`,
        [treeB.itemId],
      );
      return res.rows[0]?.name;
    });
    expect(nameOfB).toBe('Pizza Margherita (erfunden)');
  });

  it('composite FK forbids a variant of A pointing at an item of B (23503)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into menu_item_variants (tenant_id, item_id, name, price_cents)
           values ($1, $2, 'klein', 500)`,
          [tenantA.id, treeB.itemId],
        ),
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('composite FK forbids a price of A in a size of B (23503)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into menu_item_variants (tenant_id, item_id, size_id, price_cents)
           values ($1, $2, $3, 500)`,
          [tenantA.id, treeA.itemId, treeB.sizeId],
        ),
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('composite FK forbids a size of A in a category of B (23503)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into menu_category_sizes (tenant_id, category_id, name) values ($1, $2, 'Party')`,
          [tenantA.id, treeB.categoryId],
        ),
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('denies a size row for tenant B while acting as A (WITH CHECK, 42501)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into menu_category_sizes (tenant_id, category_id, name) values ($1, $2, 'Party')`,
          [tenantB.id, treeB.categoryId],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it("renaming tenant B's size while acting as A affects 0 rows", async () => {
    const affected = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query(
        `update menu_category_sizes set name = 'gekapert' where id = $1`,
        [treeB.sizeId],
      );
      return res.rowCount;
    });
    expect(affected).toBe(0);
  });

  it('composite FK forbids an item of A pointing at a category of B (23503)', async () => {
    // tenant_id = A (erfuellt WITH CHECK), aber category_id gehoert B → (A, B-Kategorie) existiert
    // nicht im zusammengesetzten Schluessel (tenant_id, id) → Fremdschluesselverletzung.
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into menu_items (tenant_id, category_id, name, tax_rate, allergens, available)
           values ($1, $2, 'Grenzgaenger (erfunden)', 'standard', '[]'::jsonb, true)`,
          [tenantA.id, treeB.categoryId],
        ),
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });
});
