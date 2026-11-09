import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, connectApp, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedDeliveryZone } from './helpers/seed-delivery.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Laufzeit-Verhalten der Liefer-Stammdaten (fluvo_app). Lieferzonen pflegt der Inhaber (Migration 0024, Q47):
// anlegen und spaltenweise aendern ja, loeschen nie (archivieren), und nur im eigenen Tenant. Oeffnungszeiten
// bleiben nur lesbar. Die reinen Rechte-/RLS-Flag-Pruefungen stehen in grants-matrix.db.test.ts und
// rls-catalogue.db.test.ts.

describe('delivery master-data at runtime (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;
  let other: SeededTenant;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    other = await seedTenant(migrator);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it('allows INSERT into delivery_zones for the own tenant', async () => {
    const res = await runAsTenant(app, tenant.id, () =>
      app.query(
        `insert into delivery_zones (tenant_id, name, delivery_fee_cents, min_order_cents)
           values ($1, 'Zone (erfunden)', 250, 1500)`,
        [tenant.id],
      ),
    );
    expect(res.rowCount).toBe(1);
  });

  it('rejects INSERT into delivery_zones for another tenant (RLS WITH CHECK)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(
          `insert into delivery_zones (tenant_id, name) values ($1, 'Schmuggel (erfunden)')`,
          [other.id],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies DELETE on delivery_zones: a zone is archived, never deleted (SQLSTATE 42501)', async () => {
    const zoneId = await seedDeliveryZone(migrator, tenant.id);
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`delete from delivery_zones where id = $1`, [zoneId]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies moving a zone to another tenant (SQLSTATE 42501)', async () => {
    const zoneId = await seedDeliveryZone(migrator, tenant.id);
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update delivery_zones set tenant_id = $2 where id = $1`, [zoneId, other.id]),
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
