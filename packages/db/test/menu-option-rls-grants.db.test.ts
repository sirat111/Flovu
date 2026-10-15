import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, connectApp, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Laufzeit-Verhalten der Options-Stammdaten (fluvo_app): nur lesen, INSERT scheitert mit 42501. Die
// reinen Rechte-/RLS-Flag-Pruefungen stehen in grants-matrix.db.test.ts und rls-catalogue.db.test.ts.

describe('menu options are read-only at runtime (fluvo_app, SQLSTATE 42501)', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it('denies INSERT into menu_options at runtime', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(
          `insert into menu_options (tenant_id, item_id, name)
             values ($1, gen_random_uuid(), 'Schmuggel-Extra (erfunden)')`,
          [tenant.id],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies INSERT into menu_option_variant_prices at runtime', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(
          `insert into menu_option_variant_prices
             (tenant_id, item_id, option_id, variant_id, surcharge_cents)
           values ($1, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 100)`,
          [tenant.id],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
