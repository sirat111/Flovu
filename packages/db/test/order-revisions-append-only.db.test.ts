import type { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectOrFail,
  newAppClient,
  newMigratorClient,
  runAsTenant,
} from './helpers/db-clients.js';
import { seedOrder, seedTenant, type SeededTenant } from './helpers/seed.js';

// AP-023, Plan B3, ADR 0022 Punkt 7 ([FEST 6/7]): Die append-only Tabelle `order_revisions` haelt den
// Kopf-Stand je Fassung (ein Bon-Stand pro Zeile), damit die Rekonstruktion ohne Ereignis-Replay geht.
// Spalten: tenant_id, order_id, revision, order_type, subtotal_cents, delivery_fee_cents, total_cents,
// delivery_zone_id, created_at, created_by (Rollen-/Actor-ID, personenfrei). RLS ENABLE **und** FORCE
// + Policy, zusammengesetzter FK (tenant_id, order_id) → orders, Laufzeitrolle NUR SELECT/INSERT
// (UPDATE/DELETE → 42501: eine Fassung wird angefuegt, nie geaendert). Zwei-Tenant-Isolation.
//
// ROT AUS DEM RICHTIGEN GRUND: Die Tabelle entsteht erst mit Migration 0006 (Phase 3). Bis dahin
// liefert information_schema/pg_class nichts und jeder Zugriff scheitert (fehlende Tabelle).

const APP_ROLE = process.env['FLUVO_APP_USER'] ?? 'fluvo_app';

// Legt eine order_revisions-Zeile als Eigentuemer unter Tenant-Kontext an (fuer Isolations-/Lesetests).
async function seedRevision(
  migrator: Client,
  tenantId: string,
  orderId: string,
  revision: number,
): Promise<void> {
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into order_revisions
         (id, tenant_id, order_id, revision, order_type, subtotal_cents, delivery_fee_cents,
          total_cents, delivery_zone_id, created_by, created_at)
       values ($1, $2, $3, $4, 'pickup', 795, null, 795, null, $5, now())`,
      [randomUUID(), tenantId, orderId, revision, randomUUID()],
    );
  });
}

describe('order_revisions table, RLS and grants (fluvo_app)', () => {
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
        where table_schema = 'public' and table_name = 'order_revisions'`,
    );
    expect(Number(res.rows[0]?.n ?? '0')).toBe(1);
  });

  it('carries the head-state columns of a revision (personenfrei)', async () => {
    const res = await migrator.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'order_revisions'`,
    );
    const columns = new Set(res.rows.map((r) => r.column_name));
    for (const expected of [
      'tenant_id',
      'order_id',
      'revision',
      'order_type',
      'subtotal_cents',
      'delivery_fee_cents',
      'total_cents',
      'delivery_zone_id',
      'created_at',
      'created_by',
    ]) {
      expect(columns.has(expected)).toBe(true);
    }
    // KEINE Personendaten im Fassungs-Kopf (Adresse/Notiz liegen in order_customer_details, Klasse a).
    for (const forbidden of ['contact_name', 'contact_phone', 'note', 'delivery_street']) {
      expect(columns.has(forbidden)).toBe(false);
    }
  });

  it('has a unique index over (tenant_id, order_id, revision)', async () => {
    const res = await migrator.query<{ indexdef: string }>(
      `select indexdef from pg_indexes
        where schemaname = 'public' and tablename = 'order_revisions'`,
    );
    const defs = res.rows.map((r) => r.indexdef.toLowerCase()).filter((d) => d.includes('unique'));
    expect(
      defs.some((d) => d.includes('tenant_id') && d.includes('order_id') && d.includes('revision')),
    ).toBe(true);
  });

  it('has RLS enabled and forced', async () => {
    const res = await migrator.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `select relrowsecurity, relforcerowsecurity
         from pg_class
        where relname = 'order_revisions' and relnamespace = 'public'::regnamespace`,
    );
    const row = res.rows[0];
    expect(row?.relrowsecurity).toBe(true);
    expect(row?.relforcerowsecurity).toBe(true);
  });

  async function priv(privilege: string): Promise<boolean> {
    const res = await migrator.query<{ has: boolean }>(
      `select has_table_privilege($1, 'public.order_revisions', $2) as has`,
      [APP_ROLE, privilege],
    );
    return res.rows[0]?.has ?? false;
  }

  it('grants fluvo_app SELECT/INSERT but never UPDATE/DELETE (append-only)', async () => {
    expect(await priv('SELECT')).toBe(true);
    expect(await priv('INSERT')).toBe(true);
    expect(await priv('UPDATE')).toBe(false);
    expect(await priv('DELETE')).toBe(false);
  });
});

describe('order_revisions is append-only and tenant-isolated at runtime (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let orderA: string;
  let orderB: string;

  beforeAll(async () => {
    app = await connectOrFail(newAppClient());
    migrator = await connectOrFail(newMigratorClient());
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    orderA = await seedOrder(migrator, tenantA.id, randomUUID());
    orderB = await seedOrder(migrator, tenantB.id, randomUUID());
    await seedRevision(migrator, tenantA.id, orderA, 1);
    await seedRevision(migrator, tenantB.id, orderB, 1);
  });

  afterAll(async () => {
    if (app) await app.end().catch(() => {});
    if (migrator) await migrator.end().catch(() => {});
  });

  it('allows INSERT of a new revision at runtime (append a fassung)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into order_revisions
             (id, tenant_id, order_id, revision, order_type, subtotal_cents, delivery_fee_cents,
              total_cents, delivery_zone_id, created_by, created_at)
           values ($1, $2, $3, 2, 'pickup', 1000, null, 1000, null, $4, now())`,
          [randomUUID(), tenantA.id, orderA, randomUUID()],
        ),
      ),
    ).resolves.toBeDefined();
  });

  it('denies UPDATE at runtime (SQLSTATE 42501 — append-only, never overwrite a fassung)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(`update order_revisions set total_cents = 0 where order_id = $1`, [orderA]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies DELETE at runtime (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(`delete from order_revisions where order_id = $1`, [orderA]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  // Pruefrunde 1 SOLLTE 7: Der zusammengesetzte Fremdschluessel `(tenant_id, order_id)` → orders
  // verbietet, als A eine Fassung auf B's Bestellung zu schreiben — selbst mit eigener tenant_id = A
  // (die WITH-CHECK-Policy liesse das durch, aber (A, orderB) existiert nicht in orders → 23503).
  it("denies writing a revision for A pointing at B's order (composite FK, 23503)", async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into order_revisions
             (id, tenant_id, order_id, revision, order_type, subtotal_cents, delivery_fee_cents,
              total_cents, delivery_zone_id, created_by, created_at)
           values ($1, $2, $3, 99, 'pickup', 100, null, 100, null, $4, now())`,
          [randomUUID(), tenantA.id, orderB, randomUUID()],
        ),
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('A sees only its own revisions, never B (tenant isolation)', async () => {
    const rows = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query<{ tenant_id: string }>(`select tenant_id from order_revisions`);
      return res.rows;
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.tenant_id === tenantA.id)).toBe(true);
    expect(rows.some((r) => r.tenant_id === tenantB.id)).toBe(false);
  });
});
