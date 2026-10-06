import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectOrFail,
  newAppClient,
  newMigratorClient,
  runAsTenant,
} from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// RLS und Rechte je neuer Bestell-Tabelle (AP-019, Migration 0002, [FEST 6/7]). Jede Tabelle hat
// ENABLE **und** FORCE ROW LEVEL SECURITY. Die Belegdaten-Tabellen (orders, order_items,
// order_customer_details) sind in dieser Scheibe append-only: `fluvo_app` hat SELECT/INSERT, aber
// KEIN UPDATE/DELETE. `order_counters` braucht zusaetzlich UPDATE (Bestellnummern-Zaehler,
// UPDATE … RETURNING je Tenant, Plan B4), aber kein DELETE. Rot aus dem richtigen Grund, solange
// Migration 0002 die Tabellen/RLS/Grants nicht angelegt hat.
//
// HINWEIS zur Vertragsluecke (im Bericht vermerkt): Der Plan nennt pauschal „fluvo_app nur
// SELECT/INSERT". Fuer `order_counters` ist das mit B4 („UPDATE … RETURNING") nicht vereinbar — hier
// zugunsten der Implementierung aufgeloest: `order_counters` darf UPDATE.

const APP_ROLE = process.env['FLUVO_APP_USER'] ?? 'fluvo_app';
const ALL_TABLES = ['orders', 'order_items', 'order_customer_details', 'order_counters'] as const;
const APPEND_ONLY = ['orders', 'order_items', 'order_customer_details'] as const;

describe('order tables RLS and grants (fluvo_app)', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it.each(ALL_TABLES)('table %s has RLS enabled and forced', async (table) => {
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

  it.each(APPEND_ONLY)(
    'grants fluvo_app SELECT/INSERT but never UPDATE/DELETE on append-only %s',
    async (table) => {
      expect(await priv(table, 'SELECT')).toBe(true);
      expect(await priv(table, 'INSERT')).toBe(true);
      expect(await priv(table, 'UPDATE')).toBe(false);
      expect(await priv(table, 'DELETE')).toBe(false);
    },
  );

  it('grants fluvo_app SELECT/INSERT/UPDATE on order_counters but never DELETE', async () => {
    expect(await priv('order_counters', 'SELECT')).toBe(true);
    expect(await priv('order_counters', 'INSERT')).toBe(true);
    expect(await priv('order_counters', 'UPDATE')).toBe(true);
    expect(await priv('order_counters', 'DELETE')).toBe(false);
  });
});

describe('order belegdaten are append-only at runtime (fluvo_app)', () => {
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

  it('denies UPDATE on orders at runtime (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update orders set status = 'cancelled' where tenant_id = $1`, [tenant.id]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies DELETE on orders at runtime (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`delete from orders where tenant_id = $1`, [tenant.id]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
