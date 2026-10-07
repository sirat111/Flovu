import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectOrFail,
  newAppClient,
  newMigratorClient,
  runAsTenant,
} from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// RLS und Rechte je neuer Stammdaten-Tabelle (AP-020, Migration 0003, [FEST 6]). Jede Tabelle hat
// ENABLE **und** FORCE ROW LEVEL SECURITY. Es sind Klasse-c-Stammdaten, die im Piloten nur GELESEN
// werden: `fluvo_app` hat NUR SELECT — INSERT/UPDATE/DELETE kommen erst mit dem Pflegebefehl (nichts
// auf Vorrat). Rot aus dem richtigen Grund, solange Migration 0003 die Tabellen/RLS/Grants nicht
// angelegt hat.

const APP_ROLE = process.env['FLUVO_APP_USER'] ?? 'fluvo_app';
const TABLES = ['delivery_zones', 'delivery_zone_areas', 'opening_hours', 'closures'] as const;

describe('delivery master-data tables RLS and grants (fluvo_app)', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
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

  async function priv(table: string, privilege: string): Promise<boolean> {
    const res = await migrator.query<{ has: boolean }>(
      `select has_table_privilege($1, $2, $3) as has`,
      [APP_ROLE, `public.${table}`, privilege],
    );
    return res.rows[0]?.has ?? false;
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
    app = await connectOrFail(newAppClient());
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
  });

  afterAll(async () => {
    if (app) await app.end().catch(() => {});
    if (migrator) await migrator.end().catch(() => {});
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
