import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, connectApp, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedDeliveryZone, seedDeliveryZoneArea } from './helpers/seed-delivery.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Laufzeit-Verhalten der Liefer-Stammdaten (fluvo_app). Lieferzonen pflegt der Inhaber (Migration 0024, Q47):
// anlegen und spaltenweise aendern ja, loeschen nie (archivieren), und nur im eigenen Tenant. Oeffnungszeiten und
// Ausnahmen ebenso (Migration 0025): anlegen und archivieren, nie loeschen. Die reinen Rechte-/RLS-Flag-Pruefungen stehen in grants-matrix.db.test.ts und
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

  it('archives a place instead of deleting it: DELETE and moving it are denied (SQLSTATE 42501)', async () => {
    const zoneId = await seedDeliveryZone(migrator, tenant.id);
    await seedDeliveryZoneArea(migrator, tenant.id, zoneId, { postalCode: '99981' });
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`delete from delivery_zone_areas where zone_id = $1`, [zoneId]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update delivery_zone_areas set postal_code = '99982' where zone_id = $1`, [
          zoneId,
        ]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    const archived = await runAsTenant(app, tenant.id, () =>
      app.query(`update delivery_zone_areas set archived_at = now() where zone_id = $1`, [zoneId]),
    );
    expect(archived.rowCount).toBe(1);
  });

  it('frees an archived place: the same place can be added again (partial unique index)', async () => {
    const zoneId = await seedDeliveryZone(migrator, tenant.id);
    await seedDeliveryZoneArea(migrator, tenant.id, zoneId, { postalCode: '99983' });
    await runAsTenant(app, tenant.id, () =>
      app.query(`update delivery_zone_areas set archived_at = now() where zone_id = $1`, [zoneId]),
    );
    const again = await runAsTenant(app, tenant.id, () =>
      app.query(
        `insert into delivery_zone_areas (tenant_id, zone_id, postal_code) values ($1, $2, '99983')`,
        [tenant.id, zoneId],
      ),
    );
    expect(again.rowCount).toBe(1);
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(
          `insert into delivery_zone_areas (tenant_id, zone_id, postal_code) values ($1, $2, '999 83')`,
          [tenant.id, zoneId],
        ),
      ),
    ).rejects.toMatchObject({ code: '23505' });
  });

  // Die Pflege der Oeffnungszeiten serialisiert sich ueber `select … for update` auf die eigene Tenant-Zeile. Das
  // braucht UPDATE auf mindestens eine Spalte von `tenants` (heute `pickup_time_minutes`, Migration 0024).
  it('lets fluvo_app lock its own tenant row, never another one', async () => {
    const own = await runAsTenant(app, tenant.id, () =>
      app.query(`select id from tenants where id = $1 for update`, [tenant.id]),
    );
    expect(own.rows).toHaveLength(1);
    const foreign = await runAsTenant(app, tenant.id, () =>
      app.query(`select id from tenants where id = $1 for update`, [other.id]),
    );
    expect(foreign.rows).toHaveLength(0);
  });

  it('allows INSERT into opening_hours and archiving, but never DELETE or a changed time', async () => {
    await runAsTenant(app, tenant.id, () =>
      app.query(
        `insert into opening_hours (tenant_id, weekday, open_time, close_time)
           values ($1, 2, '11:00', '22:00')`,
        [tenant.id],
      ),
    );
    await runAsTenant(app, tenant.id, () =>
      app.query(`update opening_hours set archived_at = now() where weekday = 2`),
    );
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update opening_hours set close_time = '23:00' where weekday = 2`),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      runAsTenant(app, tenant.id, () => app.query(`delete from opening_hours where weekday = 2`)),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('allows INSERT into closures for the own tenant, never for another or DELETE', async () => {
    await runAsTenant(app, tenant.id, () =>
      app.query(
        `insert into closures (tenant_id, kind, date_from, date_to)
           values ($1, 'feiertag', '2026-12-24', '2026-12-24')`,
        [tenant.id],
      ),
    );
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(
          `insert into closures (tenant_id, kind, date_from, date_to)
             values ($1, 'feiertag', '2026-12-24', '2026-12-24')`,
          [other.id],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      runAsTenant(app, tenant.id, () => app.query(`delete from closures where kind = 'feiertag'`)),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
