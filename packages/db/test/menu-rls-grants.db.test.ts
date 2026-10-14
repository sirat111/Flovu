import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, connectApp, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedCategory, seedItem, seedMenu, seedVariant } from './helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Laufzeit-Verhalten der Karten-Tabellen (fluvo_app): kein DELETE (Archivieren statt Loeschen),
// genau eine Karte je Tenant, Steuersatz-CHECK. Die reinen Rechte-/RLS-Flag-Pruefungen stehen in
// grants-matrix.db.test.ts und rls-catalogue.db.test.ts.

describe('menu tables — no DELETE at runtime, unique menu per tenant', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;
  let menuId: string;
  let categoryId: string;
  let itemId: string;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    menuId = await seedMenu(migrator, tenant.id);
    categoryId = await seedCategory(migrator, tenant.id, menuId);
    itemId = await seedItem(migrator, tenant.id, categoryId);
    await seedVariant(migrator, tenant.id, itemId);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it('denies DELETE on menu_items (SQLSTATE 42501 — archiving instead of deleting)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`delete from menu_items where id = $1`, [itemId]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('enforces exactly one menu per tenant (unique (tenant_id), 23505)', async () => {
    await expect(seedMenu(migrator, tenant.id)).rejects.toMatchObject({ code: '23505' });
  });

  it('rejects an unknown tax_rate via the DB CHECK (defence in depth, 23514)', async () => {
    await expect(
      runAsTenant(migrator, tenant.id, () =>
        migrator.query(
          `insert into menu_items (tenant_id, category_id, name, tax_rate, allergens, available)
           values ($1, $2, 'Falschsteuer (erfunden)', '16', '[]'::jsonb, true)`,
          [tenant.id, categoryId],
        ),
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});
