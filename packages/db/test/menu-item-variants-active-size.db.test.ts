import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectApp, connectMigrator, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedCategory, seedCategorySize, seedItem, seedMenu } from './helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Preis je Gericht und Groesse zur Laufzeit (fluvo_app, ADR 0054 Nachtrag): Eindeutig ist nur der aktive Preis einer
// Groesse; archivierte Zeilen derselben Groesse duerfen daneben stehen (nach Umwandeln oder Hin-und-zurueck-Umhaengen).
// Umwandeln und Umhaengen setzen `size_id` und leeren den Namen; Groesse und Name schliessen sich weiter aus.

describe('menu_item_variants: one active price per size (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;
  let categoryId: string;
  let itemId: string;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    const menuId = await seedMenu(migrator, tenant.id);
    categoryId = await seedCategory(migrator, tenant.id, menuId, { name: 'Pizza' });
    itemId = await seedItem(migrator, tenant.id, categoryId);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  function insertVariant(sizeId: string | null, name: string | null, archived = false) {
    return runAsTenant(app, tenant.id, () =>
      app.query<{ id: string }>(
        `insert into menu_item_variants (tenant_id, item_id, size_id, name, price_cents, archived_at)
         values ($1, $2, $3, $4, 900, ${archived ? 'now()' : 'null'}) returning id`,
        [tenant.id, itemId, sizeId, name],
      ),
    );
  }

  it('allows archived prices of a size next to its one active price', async () => {
    const size = await seedCategorySize(migrator, tenant.id, categoryId, { name: 'Party' });
    await insertVariant(size, null, true);
    await insertVariant(size, null, true);
    await insertVariant(size, null);
    await expect(insertVariant(size, null)).rejects.toMatchObject({
      code: '23505',
      constraint: 'menu_item_variants_tenant_item_size_active_uq',
    });
  });

  it('lets fluvo_app turn the single price into a size, and keeps size and name exclusive', async () => {
    const size = await seedCategorySize(migrator, tenant.id, categoryId, { name: 'Familie' });
    const other = await seedItem(migrator, tenant.id, categoryId);
    const single = await runAsTenant(migrator, tenant.id, () =>
      migrator.query<{ id: string }>(
        `insert into menu_item_variants (tenant_id, item_id, size_id, name, price_cents)
         values ($1, $2, null, 'Standard', 800) returning id`,
        [tenant.id, other],
      ),
    );
    const id = single.rows[0]?.id;
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update menu_item_variants set size_id = $2 where id = $1`, [id, size]),
      ),
    ).rejects.toMatchObject({ code: '23514' });
    const done = await runAsTenant(app, tenant.id, () =>
      app.query(`update menu_item_variants set size_id = $2, name = null where id = $1`, [
        id,
        size,
      ]),
    );
    expect(done.rowCount).toBe(1);
  });
});
