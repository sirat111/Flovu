import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, connectApp, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedDeliveryZone } from './helpers/seed-delivery.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Laufzeit-Verhalten der Liefer-Stammdaten (fluvo_app). Lieferzonen pflegt der Inhaber (Migration 0024, Q47): anlegen
// und spaltenweise aendern ja, loeschen nie (archivieren), und nur im eigenen Tenant. Seit Migration 0028 (ADR 0053)
// traegt die Zone ihre PLZ und einen eindeutigen Namen; die fruehere Ortsliste ist stillgelegt. Oeffnungszeiten und
// Ausnahmen ebenso (Migration 0025): anlegen und archivieren, nie loeschen. Die reinen Rechte-/RLS-Flag-Pruefungen
// stehen in grants-matrix.db.test.ts und rls-catalogue.db.test.ts.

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

  it('lets fluvo_app change the postal code of its own zone, never of another tenant (ADR 0053)', async () => {
    const own = await seedDeliveryZone(migrator, tenant.id, { name: 'PLZ eigen (erfunden)' });
    const foreign = await seedDeliveryZone(migrator, other.id, { name: 'PLZ fremd (erfunden)' });
    const changed = await runAsTenant(app, tenant.id, () =>
      app.query(`update delivery_zones set postal_code = '99981' where id = $1`, [own]),
    );
    expect(changed.rowCount).toBe(1);
    const untouched = await runAsTenant(app, tenant.id, () =>
      app.query(`update delivery_zones set postal_code = '99981' where id = $1`, [foreign]),
    );
    expect(untouched.rowCount).toBe(0);
  });

  it('keeps the name of an active zone unique per tenant, compared without case and outer blanks', async () => {
    const insert = (tenantId: string, name: string) =>
      runAsTenant(app, tenantId, () =>
        app.query(
          `insert into delivery_zones (tenant_id, name, postal_code, delivery_fee_cents, min_order_cents)
             values ($1, $2, '99984', 250, 1500) returning id`,
          [tenantId, name],
        ),
      );
    const first = await insert(tenant.id, 'Neudorf/Nord (erfunden)');
    await expect(insert(tenant.id, ' neudorf/NORD (erfunden) ')).rejects.toMatchObject({
      code: '23505',
    });
    // Ein anderes Restaurant darf denselben Namen haben.
    expect((await insert(other.id, 'Neudorf/Nord (erfunden)')).rowCount).toBe(1);
    // Eine entfernte Zone gibt ihren Namen frei.
    await runAsTenant(app, tenant.id, () =>
      app.query(`update delivery_zones set archived_at = now() where id = $1`, [
        (first.rows[0] as { id: string }).id,
      ]),
    );
    expect((await insert(tenant.id, 'Neudorf/Nord (erfunden)')).rowCount).toBe(1);
  });

  it('denies every access to the retired place list delivery_zone_areas (SQLSTATE 42501)', async () => {
    const zoneId = await seedDeliveryZone(migrator, tenant.id, { name: 'Stillgelegt (erfunden)' });
    for (const [query, params] of [
      [`select id from delivery_zone_areas`, []],
      [
        `insert into delivery_zone_areas (tenant_id, zone_id, postal_code) values ($1, $2, '99983')`,
        [tenant.id, zoneId],
      ],
      [`update delivery_zone_areas set archived_at = now() where zone_id = $1`, [zoneId]],
      [`delete from delivery_zone_areas where zone_id = $1`, [zoneId]],
    ] as const) {
      await expect(
        runAsTenant(app, tenant.id, () => app.query(query, [...params])),
      ).rejects.toMatchObject({ code: '42501' });
    }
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
