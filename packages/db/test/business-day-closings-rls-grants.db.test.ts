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

// ANFORDERUNG GEAENDERT, ADR 0023 (AP-024, 2026-10-08). Frueher (AP-022, Migration 0005): die Tabelle
// `business_day_closings` wird angelegt, aber nur GELESEN — `fluvo_app` hatte NUR SELECT. Mit der
// Tagesabschluss-Scheibe SCHREIBT der Inhaber nun den Abschluss: `fluvo_app` bekommt zusaetzlich INSERT
// (die Tabelle bleibt append-only — UPDATE/DELETE weiterhin verboten). Dieser Test ist deshalb mit
// Begruendung UMFORMULIERT: er erwartet jetzt SELECT **und** INSERT und ein erfolgreiches Laufzeit-INSERT.
//
// ROT AUS DEM RICHTIGEN GRUND: Der INSERT-Grant kommt erst mit der AP-024-Migration (Phase 3). Bis
// dahin hat `fluvo_app` kein INSERT (has_table_privilege('INSERT') = false) und ein Laufzeit-INSERT
// scheitert mit 42501 — genau diese beiden „jetzt erlaubt"-Erwartungen sind rot. RLS ENABLE+FORCE,
// Zwei-Tenant-Isolation, kein Zugriff ohne Tenant und die UPDATE/DELETE-Sperre bleiben gruen.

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

  it('grants fluvo_app SELECT AND INSERT but never UPDATE/DELETE (AP-024: Tagesabschluss writes, append-only)', async () => {
    expect(await priv('SELECT')).toBe(true);
    // AP-024: der Inhaber schreibt den Tagesabschluss → INSERT jetzt erlaubt (rot bis Phase 3).
    expect(await priv('INSERT')).toBe(true);
    // Append-only: nie Aendern/Loeschen (bleibt gruen).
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

  it('allows INSERT of a closing at runtime (AP-024: Tagesabschluss writes; rot bis Phase 3)', async () => {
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
