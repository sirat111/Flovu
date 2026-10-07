import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectOrFail,
  newAppClient,
  newMigratorClient,
  runAsTenant,
} from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// RLS und Rechte je neuer Options-Tabelle (AP-021, Migration 0004, [FEST 6]). Jede Tabelle hat ENABLE
// **und** FORCE ROW LEVEL SECURITY. Es sind Klasse-c-Stammdaten, die im Piloten nur GELESEN werden:
// `fluvo_app` hat NUR SELECT — INSERT/UPDATE/DELETE kommen erst mit dem Pflegebefehl (nichts auf
// Vorrat, Seed laeuft ueber die Eigentuemer-Rolle). ROT aus dem richtigen Grund, solange Migration
// 0004 die Tabellen/RLS/Grants nicht angelegt hat.

const APP_ROLE = process.env['FLUVO_APP_USER'] ?? 'fluvo_app';
const TABLES = ['menu_options', 'menu_option_variant_prices'] as const;

describe('menu options tables RLS and grants (fluvo_app)', () => {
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

describe('menu options are read-only at runtime (fluvo_app, SQLSTATE 42501)', () => {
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
