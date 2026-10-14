import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hasTablePrivilege } from './helpers/grants.js';
import { connectMigrator, connectApp, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// RLS und Rechte je Stammdaten-Tabelle (Migration 0003, [FEST 6]). Jede Tabelle hat
// ENABLE **und** FORCE ROW LEVEL SECURITY. Es sind Klasse-c-Stammdaten, die im Piloten nur GELESEN
// werden: `fluvo_app` hat NUR SELECT — INSERT/UPDATE/DELETE kommen erst mit dem Pflegebefehl (nichts
// auf Vorrat).

const TABLES = ['delivery_zones', 'delivery_zone_areas', 'opening_hours', 'closures'] as const;

describe('delivery master-data tables RLS and grants (fluvo_app)', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it.each(TABLES)('table %s has RLS enabled and forced', async (table) => {
    const res = await migrator.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `select relrowsecurity, relforcerowsecurity
         from pg_class
        where relname = $1 and relnamespace = 'public'::regnamespace`,
      [table],
    );
    const row = res.rows[0];
    expect(row).toBeDefined();
    expect(row?.relrowsecurity).toBe(true);
    expect(row?.relforcerowsecurity).toBe(true);
  });

  function priv(table: string, privilege: string): Promise<boolean> {
    return hasTablePrivilege(migrator, table, privilege);
  }

  it.each(TABLES)('grants fluvo_app SELECT only on %s (no INSERT/UPDATE/DELETE)', async (table) => {
    expect(await priv(table, 'SELECT')).toBe(true);
    expect(await priv(table, 'INSERT')).toBe(false);
    expect(await priv(table, 'UPDATE')).toBe(false);
    expect(await priv(table, 'DELETE')).toBe(false);
  });
});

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
