import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectApp, connectMigrator, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedCategory, seedCategorySize, seedItem, seedMenu } from './helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Laufzeit-Verhalten der Groessen einer Kategorie und der Preise je Groesse (fluvo_app, Migration 0031, ADR 0054):
// Name je Kategorie eindeutig ohne Gross/klein unter den aktiven, nie DELETE, Kategorie und Tenant einer Groesse fest;
// ohne Tenant-Kontext keine Zeile. Die reinen Rechte stehen in grants-matrix.db.test.ts.

describe('menu_category_sizes at runtime (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;
  let categoryId: string;
  let otherCategoryId: string;
  let itemId: string;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    const menuId = await seedMenu(migrator, tenant.id);
    categoryId = await seedCategory(migrator, tenant.id, menuId, { name: 'Pizza' });
    otherCategoryId = await seedCategory(migrator, tenant.id, menuId, { name: 'Pasta' });
    itemId = await seedItem(migrator, tenant.id, categoryId);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  function insertSize(category: string, name: string) {
    return runAsTenant(app, tenant.id, () =>
      app.query<{ id: string }>(
        `insert into menu_category_sizes (tenant_id, category_id, name) values ($1, $2, $3) returning id`,
        [tenant.id, category, name],
      ),
    );
  }

  it('keeps a size name unique per category regardless of case, and frees it when archived', async () => {
    const first = await insertSize(categoryId, 'Party');
    await expect(insertSize(categoryId, 'PARTY')).rejects.toMatchObject({
      code: '23505',
      constraint: 'menu_category_sizes_tenant_category_name_uq',
    });
    expect((await insertSize(otherCategoryId, 'Party')).rowCount).toBe(1);
    await runAsTenant(app, tenant.id, () =>
      app.query(`update menu_category_sizes set archived_at = now() where id = $1`, [
        first.rows[0]?.id,
      ]),
    );
    expect((await insertSize(categoryId, 'Party')).rowCount).toBe(1);
  });

  it('denies DELETE and keeps category and tenant of a size fixed (42501)', async () => {
    const id = await seedCategorySize(migrator, tenant.id, categoryId, { name: 'Familie' });
    for (const statement of [
      'delete from menu_category_sizes where id = $1',
      'update menu_category_sizes set category_id = tenant_id where id = $1',
    ]) {
      await expect(
        runAsTenant(app, tenant.id, () => app.query(statement, [id])),
      ).rejects.toMatchObject({ code: '42501' });
    }
  });

  it('allows one single price per dish and one price per size of a dish', async () => {
    const size = await seedCategorySize(migrator, tenant.id, categoryId, { name: 'Riesig' });
    const insertVariant = (sizeId: string | null, name: string | null) =>
      runAsTenant(app, tenant.id, () =>
        app.query(
          `insert into menu_item_variants (tenant_id, item_id, size_id, name, price_cents)
           values ($1, $2, $3, $4, 900)`,
          [tenant.id, itemId, sizeId, name],
        ),
      );
    await insertVariant(size, null);
    await expect(insertVariant(size, null)).rejects.toMatchObject({ code: '23505' });
    await insertVariant(null, 'Standard');
    await expect(insertVariant(null, 'Standard')).rejects.toMatchObject({
      code: '23505',
      constraint: 'menu_item_variants_tenant_item_single_uq',
    });
    // Genau eines von Groesse und Name.
    await expect(insertVariant(size, 'klein')).rejects.toMatchObject({ code: '23514' });
    await expect(insertVariant(null, null)).rejects.toMatchObject({ code: '23514' });
  });

  it('shows no size at all without a tenant context', async () => {
    await expect(app.query('select id from menu_category_sizes')).rejects.toMatchObject({
      code: expect.stringMatching(/^(42704|22P02)$/),
    });
  });
});
