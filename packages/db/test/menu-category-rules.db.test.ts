import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, connectApp, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedCategory, seedMenu } from './helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Laufzeit-Verhalten der Kategorien (fluvo_app, Migration 0030): Der Inhaber legt an, benennt um, verschiebt und
// entfernt per `archived_at`, geloescht wird nie. Je Restaurant gibt es jeden Namen unter den nicht entfernten
// Kategorien einmal, ohne Gross/klein; ein entfernter Name ist wieder frei, ein anderes Restaurant hat seine eigenen.
// Die reinen Rechte-/RLS-Flag-Pruefungen stehen in grants-matrix.db.test.ts und rls-catalogue.db.test.ts.

describe('menu categories at runtime (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;
  let other: SeededTenant;
  let menuId: string;
  let otherMenuId: string;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    other = await seedTenant(migrator);
    menuId = await seedMenu(migrator, tenant.id);
    otherMenuId = await seedMenu(migrator, other.id);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  function insert(asTenant: string, rowTenant: string, menu: string, name: string) {
    return runAsTenant(app, asTenant, () =>
      app.query<{ id: string }>(
        `insert into menu_categories (tenant_id, menu_id, name) values ($1, $2, $3) returning id`,
        [rowTenant, menu, name],
      ),
    );
  }

  it('allows INSERT, renaming, sorting and archiving in the own tenant', async () => {
    const res = await insert(tenant.id, tenant.id, menuId, 'Dessert (erfunden)');
    const id = res.rows[0]?.id;
    const update = await runAsTenant(app, tenant.id, () =>
      app.query(
        `update menu_categories set name = 'Nachtisch (erfunden)', sort_order = 3, archived_at = now()
          where id = $1`,
        [id],
      ),
    );
    expect(update.rowCount).toBe(1);
  });

  it('rejects INSERT into another tenant (RLS WITH CHECK)', async () => {
    await expect(
      insert(tenant.id, other.id, otherMenuId, 'Schmuggel (erfunden)'),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies DELETE: a category is archived, never deleted (SQLSTATE 42501)', async () => {
    const id = await seedCategory(migrator, tenant.id, menuId, { name: 'Löschversuch (erfunden)' });
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`delete from menu_categories where id = $1`, [id]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('keeps a name unique per restaurant regardless of case (23505)', async () => {
    await insert(tenant.id, tenant.id, menuId, 'Salate (erfunden)');
    await expect(insert(tenant.id, tenant.id, menuId, 'SALATE (erfunden)')).rejects.toMatchObject({
      code: '23505',
      constraint: 'menu_categories_tenant_name_uq',
    });
  });

  it('frees the name of an archived category and leaves other restaurants alone', async () => {
    const first = await insert(tenant.id, tenant.id, menuId, 'Suppen (erfunden)');
    await runAsTenant(app, tenant.id, () =>
      app.query(`update menu_categories set archived_at = now() where id = $1`, [
        first.rows[0]?.id,
      ]),
    );
    const again = await insert(tenant.id, tenant.id, menuId, 'Suppen (erfunden)');
    expect(again.rowCount).toBe(1);
    const elsewhere = await insert(other.id, other.id, otherMenuId, 'Suppen (erfunden)');
    expect(elsewhere.rowCount).toBe(1);
  });
});
