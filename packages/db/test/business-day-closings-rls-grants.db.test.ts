import type { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hasTablePrivilege } from './helpers/grants.js';
import { connectMigrator, connectApp, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// ADR 0023: Der Inhaber SCHREIBT den Tagesabschluss in `business_day_closings` — `fluvo_app` hat
// SELECT und INSERT. Die Tabelle ist append-only: UPDATE/DELETE bleiben verboten. Dazu RLS
// ENABLE+FORCE, Zwei-Tenant-Isolation und kein Zugriff ohne Tenant.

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
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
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

  function priv(privilege: string): Promise<boolean> {
    return hasTablePrivilege(migrator, 'business_day_closings', privilege);
  }

  it('grants fluvo_app SELECT AND INSERT but never UPDATE/DELETE (Tagesabschluss writes, append-only)', async () => {
    expect(await priv('SELECT')).toBe(true);
    // Der Inhaber schreibt den Tagesabschluss → INSERT erlaubt.
    expect(await priv('INSERT')).toBe(true);
    // Append-only: nie Aendern/Loeschen.
    expect(await priv('UPDATE')).toBe(false);
    expect(await priv('DELETE')).toBe(false);
  });
});

describe('business_day_closings is append-only and tenant-isolated at runtime (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  const DATE = '2026-10-06';

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    await seedClosing(migrator, tenantA.id, DATE);
    await seedClosing(migrator, tenantB.id, DATE);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it('allows INSERT of a closing at runtime (Tagesabschluss writes)', async () => {
    // Anderer Geschaeftstag als der Seed (DATE), damit die Unique (tenant_id, business_date) nicht greift.
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into business_day_closings (id, tenant_id, business_date, closed_by, closed_at)
           values ($1, $2, '2026-10-07'::date, $3, now())`,
          [randomUUID(), tenantA.id, randomUUID()],
        ),
      ),
    ).resolves.toBeDefined();
  });

  it('still denies UPDATE at runtime (SQLSTATE 42501 — append-only)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `update business_day_closings set closed_at = now() where business_date = $1::date`,
          [DATE],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('still denies DELETE at runtime (SQLSTATE 42501 — append-only)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(`delete from business_day_closings where business_date = $1::date`, [DATE]),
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
    // Nach dem Laufzeit-INSERT oben kann A mehr als einen Abschluss haben — maßgeblich ist, dass JEDE
    // sichtbare Zeile A gehoert und KEINE B (Mandantentrennung), nicht die genaue Anzahl.
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows.every((r) => r.tenant_id === tenantA.id)).toBe(true);
    expect(rows.some((r) => r.tenant_id === tenantB.id)).toBe(false);
  });

  it('yields no rows without a tenant context (fresh connection, SQLSTATE 42704)', async () => {
    const fresh = await connectApp();
    try {
      await expect(fresh.query(`select count(*) from business_day_closings`)).rejects.toMatchObject(
        { code: '42704' },
      );
    } finally {
      await fresh.end().catch(() => {});
    }
  });
});
