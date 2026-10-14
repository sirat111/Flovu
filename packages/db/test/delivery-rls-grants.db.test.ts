import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, connectApp, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Laufzeit-Verhalten der Liefer-Stammdaten (fluvo_app): nur lesen, INSERT scheitert mit 42501. Die
// reinen Rechte-/RLS-Flag-Pruefungen stehen in grants-matrix.db.test.ts und rls-catalogue.db.test.ts.

describe('delivery master-data are read-only at runtime (fluvo_app)', () => {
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

  it('denies INSERT into delivery_zones at runtime (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(
          `insert into delivery_zones (tenant_id, name) values ($1, 'Schmuggel (erfunden)')`,
          [tenant.id],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies INSERT into opening_hours at runtime (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(
          `insert into opening_hours (tenant_id, weekday, open_time, close_time)
             values ($1, 2, '11:00', '22:00')`,
          [tenant.id],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
