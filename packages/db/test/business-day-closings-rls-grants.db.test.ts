import type { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectOrFail,
  newAppClient,
  newMigratorClient,
  runAsTenant,
} from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// AP-022, Migration 0005, architect-Entscheidung 4 ([FEST 6]): Die Tabelle `business_day_closings`
// (Tagesabschluss je `(tenant_id, business_date)`) wird jetzt nach K5 angelegt. AP-022 LIEST sie nur
// (Storno aus Endzustand nur bis zum Abschluss) — das Schreiben kommt mit der Tagesabschluss-Scheibe.
// Daher: RLS ENABLE **und** FORCE, `fluvo_app` nur SELECT (INSERT/UPDATE/DELETE → 42501),
// Zwei-Tenant-Isolation, und ohne gesetzten Tenant keine Zeile. Rot aus dem richtigen Grund, solange
// Migration 0005 die Tabelle/RLS/Grants nicht angelegt hat.

const APP_ROLE = process.env['FLUVO_APP_USER'] ?? 'fluvo_app';

async function seedClosing(
  migrator: Client,
  tenantId: string,
  businessDate: string,
): Promise<void> {
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into business_day_closings (id, tenant_id, business_date, closed_by, closed_at)
       values ($1, $2, $3::date, $4, now())`,
      [randomUUID(), tenantId, businessDate, randomUUID()],
    );
  });
}

describe('business_day_closings table, RLS and grants (fluvo_app)', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it('table exists in the public schema', async () => {
    const res = await migrator.query<{ n: string }>(
      `select count(*)::text as n
         from information_schema.tables
        where table_schema = 'public' and table_name = 'business_day_closings'`,
    );
    expect(Number(res.rows[0]?.n ?? '0')).toBe(1);
  });

  it('has a unique index over (tenant_id, business_date)', async () => {
    const res = await migrator.query<{ indexdef: string }>(
      `select indexdef from pg_indexes
        where schemaname = 'public' and tablename = 'business_day_closings'`,
    );
    const defs = res.rows.map((r) => r.indexdef.toLowerCase()).filter((d) => d.includes('unique'));
    expect(defs.some((d) => d.includes('tenant_id') && d.includes('business_date'))).toBe(true);
  });

  it('has RLS enabled and forced', async () => {
    const res = await migrator.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `select relrowsecurity, relforcerowsecurity
         from pg_class
        where relname = 'business_day_closings' and relnamespace = 'public'::regnamespace`,
    );
    const row = res.rows[0];
    expect(row?.relrowsecurity).toBe(true);
    expect(row?.relforcerowsecurity).toBe(true);
  });

  async function priv(privilege: string): Promise<boolean> {
    const res = await migrator.query<{ has: boolean }>(
      `select has_table_privilege($1, 'public.business_day_closings', $2) as has`,
      [APP_ROLE, privilege],
    );
    return res.rows[0]?.has ?? false;
  }

  it('grants fluvo_app SELECT only (no INSERT/UPDATE/DELETE)', async () => {
    expect(await priv('SELECT')).toBe(true);
    expect(await priv('INSERT')).toBe(false);
    expect(await priv('UPDATE')).toBe(false);
    expect(await priv('DELETE')).toBe(false);
  });
});

describe('business_day_closings is read-only and tenant-isolated at runtime (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  const DATE = '2026-10-06';

  beforeAll(async () => {
    app = await connectOrFail(newAppClient());
    migrator = await connectOrFail(newMigratorClient());
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    await seedClosing(migrator, tenantA.id, DATE);
    await seedClosing(migrator, tenantB.id, DATE);
  });

  afterAll(async () => {
    if (app) await app.end().catch(() => {});
    if (migrator) await migrator.end().catch(() => {});
  });

  it('denies INSERT at runtime (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into business_day_closings (id, tenant_id, business_date, closed_by, closed_at)
           values ($1, $2, current_date, $3, now())`,
          [randomUUID(), tenantA.id, randomUUID()],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('A sees only its own closing, never B (tenant isolation)', async () => {
    const rows = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query<{ tenant_id: string }>(
        `select tenant_id from business_day_closings`,
      );
      return res.rows;
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tenant_id).toBe(tenantA.id);
    expect(rows.some((r) => r.tenant_id === tenantB.id)).toBe(false);
  });

  it('yields no rows without a tenant context (fresh connection, SQLSTATE 42704)', async () => {
    const fresh = await connectOrFail(newAppClient());
    try {
      await expect(fresh.query(`select count(*) from business_day_closings`)).rejects.toMatchObject(
        { code: '42704' },
      );
    } finally {
      await fresh.end().catch(() => {});
    }
  });
});
