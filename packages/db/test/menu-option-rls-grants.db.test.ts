import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, connectApp, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import {
  seedCategory,
  seedItem,
  seedMenu,
  seedOption,
  seedOptionVariantPrice,
  seedVariant,
} from './helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Laufzeit-Verhalten der Extras (fluvo_app). Extras pflegt der Inhaber (Migration 0027): anlegen, den Aufpreis
// aendern und archivieren ja, loeschen nie, und nur im eigenen Tenant. Je Gericht gibt es jeden Namen unter den
// aktiven Extras einmal, ohne Gross/klein. Die reinen Rechte-/RLS-Flag-Pruefungen stehen in grants-matrix.db.test.ts
// und rls-catalogue.db.test.ts.

interface Dish {
  readonly itemId: string;
  readonly variantId: string;
}

describe('menu options at runtime (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;
  let other: SeededTenant;
  let dish: Dish;
  let otherDish: Dish;

  async function seedDish(t: string): Promise<Dish> {
    const menuId = await seedMenu(migrator, t);
    const categoryId = await seedCategory(migrator, t, menuId);
    const itemId = await seedItem(migrator, t, categoryId, { name: 'Pizza (erfunden)' });
    const variantId = await seedVariant(migrator, t, itemId, { name: 'klein', priceCents: 800 });
    return { itemId, variantId };
  }

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    other = await seedTenant(migrator);
    dish = await seedDish(tenant.id);
    otherDish = await seedDish(other.id);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  function insertOption(asTenant: string, rowTenant: string, itemId: string, name: string) {
    return runAsTenant(app, asTenant, () =>
      app.query<{ id: string }>(
        `insert into menu_options (tenant_id, item_id, name) values ($1, $2, $3) returning id`,
        [rowTenant, itemId, name],
      ),
    );
  }

  it('allows INSERT of an extra and its surcharge for the own tenant', async () => {
    const res = await insertOption(tenant.id, tenant.id, dish.itemId, 'Käse (erfunden)');
    const optionId = res.rows[0]?.id;
    const price = await runAsTenant(app, tenant.id, () =>
      app.query(
        `insert into menu_option_variant_prices
           (tenant_id, item_id, option_id, variant_id, surcharge_cents)
         values ($1, $2, $3, $4, 100)`,
        [tenant.id, dish.itemId, optionId, dish.variantId],
      ),
    );
    expect(price.rowCount).toBe(1);
  });

  it('rejects INSERT of an extra for another tenant (RLS WITH CHECK)', async () => {
    await expect(
      insertOption(tenant.id, other.id, otherDish.itemId, 'Schmuggel-Extra (erfunden)'),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies DELETE on both tables: an extra is archived, never deleted (SQLSTATE 42501)', async () => {
    const optionId = await seedOption(migrator, tenant.id, dish.itemId, {
      name: 'Löschversuch (erfunden)',
    });
    await seedOptionVariantPrice(migrator, tenant.id, {
      itemId: dish.itemId,
      optionId,
      variantId: dish.variantId,
      surchargeCents: 50,
    });
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`delete from menu_option_variant_prices where option_id = $1`, [optionId]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`delete from menu_options where id = $1`, [optionId]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('lets an extra change only archived_at and a surcharge only its amount (SQLSTATE 42501)', async () => {
    const optionId = await seedOption(migrator, tenant.id, dish.itemId, {
      name: 'Spalten (erfunden)',
    });
    await seedOptionVariantPrice(migrator, tenant.id, {
      itemId: dish.itemId,
      optionId,
      variantId: dish.variantId,
      surchargeCents: 50,
    });
    const archived = await runAsTenant(app, tenant.id, () =>
      app.query(`update menu_options set archived_at = now() where id = $1`, [optionId]),
    );
    expect(archived.rowCount).toBe(1);
    const repriced = await runAsTenant(app, tenant.id, () =>
      app.query(`update menu_option_variant_prices set surcharge_cents = 70 where option_id = $1`, [
        optionId,
      ]),
    );
    expect(repriced.rowCount).toBe(1);
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update menu_options set name = 'Umbenannt (erfunden)' where id = $1`, [
          optionId,
        ]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update menu_option_variant_prices set variant_id = $2 where option_id = $1`, [
          optionId,
          dish.variantId,
        ]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('keeps each name once per dish among active extras, and a removed extra frees it', async () => {
    const first = await insertOption(tenant.id, tenant.id, dish.itemId, 'Oliven (erfunden)');
    await expect(
      insertOption(tenant.id, tenant.id, dish.itemId, 'OLIVEN (erfunden)'),
    ).rejects.toMatchObject({ code: '23505', constraint: 'menu_options_tenant_item_name_uq' });
    await runAsTenant(app, tenant.id, () =>
      app.query(`update menu_options set archived_at = now() where id = $1`, [first.rows[0]?.id]),
    );
    const again = await insertOption(tenant.id, tenant.id, dish.itemId, 'Oliven (erfunden)');
    expect(again.rowCount).toBe(1);
  });
});
