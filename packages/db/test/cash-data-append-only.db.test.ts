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

// AP-024, Migration (Phase 3), ADR 0023 ([FEST 6/7], Skill fluvo-fiscal). Die neuen Kassendaten-Tabellen
// des Tresen-Abschlusses:
//  - `staff_shifts`       (Beschaeftigtendaten, § 26 BDSG / Anwalt A5 — NICHT Klasse c und KEINE
//                          Kassendaten): RLS ENABLE+FORCE+Policy, unique (tenant_id, id); Laufzeitrolle
//                          SELECT/INSERT + SPALTENBESCHRAENKTES UPDATE (status, ended_at); kein DELETE.
//  - `order_collections`  (append-only Kassendaten): RLS, zusammengesetzte FKs (tenant_id, order_id) →
//                          orders und (tenant_id, shift_id) → staff_shifts, unique (tenant_id, order_id);
//                          Laufzeitrolle NUR SELECT/INSERT — kein UPDATE/DELETE.
//  - `cash_settlements`   (append-only, Klasse b): RLS, unique (tenant_id, shift_id); SELECT/INSERT.
//  - `cash_settlement_confirmations` (append-only): RLS, unique (tenant_id, settlement_id); SELECT/INSERT.
//  - `business_day_closings`: bekommt jetzt zusaetzlich INSERT (bisher nur SELECT) — der Tagesabschluss
//                          schreibt (AP-024). Die Reformulierung des reinen Lese-Grants steht in
//                          business-day-closings-rls-grants.db.test.ts.
//
// ROT AUS DEM RICHTIGEN GRUND: Die vier Tabellen entstehen erst mit der AP-024-Migration (Phase 3); bis
// dahin liefern information_schema/pg_class nichts und has_(table|column)_privilege wirft (42P01). Der
// INSERT-Grant auf `business_day_closings` fehlt bis Phase 3 ebenfalls.

const APP_ROLE = process.env['FLUVO_APP_USER'] ?? 'fluvo_app';

const NEW_APPEND_ONLY_TABLES = [
  'order_collections',
  'cash_settlements',
  'cash_settlement_confirmations',
] as const;

const EXPECTED_COLUMNS: Record<string, readonly string[]> = {
  staff_shifts: [
    'id',
    'tenant_id',
    'user_id',
    'device_id',
    'started_at',
    'ended_at',
    'status',
    'business_date',
  ],
  order_collections: [
    'id',
    'tenant_id',
    'order_id',
    'shift_id',
    'collected_by',
    'cash_cents',
    'voucher_cents',
    'collected_at',
    'occurred_at',
    'collected_late',
  ],
  cash_settlements: [
    'id',
    'tenant_id',
    'shift_id',
    'user_id',
    'expected_cash_cents',
    'expected_voucher_cents',
    'voucher_count',
    'reported_cash_cents',
    'comment',
    'settled_at',
    'reported_by',
  ],
  cash_settlement_confirmations: [
    'id',
    'tenant_id',
    'settlement_id',
    'confirmed_by',
    'self_confirmed',
    'closed_with_discrepancy',
    'discrepancy_reason',
    'confirmed_at',
  ],
};

const UNIQUE_COLUMNS: Record<string, readonly string[]> = {
  staff_shifts: ['tenant_id', 'id'],
  order_collections: ['tenant_id', 'order_id'],
  cash_settlements: ['tenant_id', 'shift_id'],
  cash_settlement_confirmations: ['tenant_id', 'settlement_id'],
};

describe('AP-024 cash-data tables — structure, RLS, grants, unique indexes', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function tableExists(table: string): Promise<boolean> {
    const res = await migrator.query<{ n: string }>(
      `select count(*)::text as n from information_schema.tables
        where table_schema = 'public' and table_name = $1`,
      [table],
    );
    return Number(res.rows[0]?.n ?? '0') === 1;
  }

  async function columns(table: string): Promise<Set<string>> {
    const res = await migrator.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = $1`,
      [table],
    );
    return new Set(res.rows.map((r) => r.column_name));
  }

  async function rls(table: string): Promise<{ enabled: boolean; forced: boolean }> {
    const res = await migrator.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `select relrowsecurity, relforcerowsecurity from pg_class
        where relname = $1 and relnamespace = 'public'::regnamespace`,
      [table],
    );
    const row = res.rows[0];
    return { enabled: row?.relrowsecurity ?? false, forced: row?.relforcerowsecurity ?? false };
  }

  async function tablePriv(table: string, privilege: string): Promise<boolean> {
    const res = await migrator.query<{ has: boolean }>(
      `select has_table_privilege($1, $2, $3) as has`,
      [APP_ROLE, `public.${table}`, privilege],
    );
    return res.rows[0]?.has ?? false;
  }

  async function colPriv(table: string, column: string): Promise<boolean> {
    const res = await migrator.query<{ has: boolean }>(
      `select has_column_privilege($1, $2, $3, 'UPDATE') as has`,
      [APP_ROLE, `public.${table}`, column],
    );
    return res.rows[0]?.has ?? false;
  }

  async function uniqueOver(table: string, cols: readonly string[]): Promise<boolean> {
    const res = await migrator.query<{ indexdef: string }>(
      `select indexdef from pg_indexes where schemaname = 'public' and tablename = $1`,
      [table],
    );
    const defs = res.rows.map((r) => r.indexdef.toLowerCase()).filter((d) => d.includes('unique'));
    return defs.some((d) => cols.every((c) => d.includes(c)));
  }

  const ALL_TABLES = ['staff_shifts', ...NEW_APPEND_ONLY_TABLES] as const;

  it.each(ALL_TABLES)('%s exists in the public schema', async (table) => {
    expect(await tableExists(table)).toBe(true);
  });

  it.each(ALL_TABLES)('%s carries its expected columns', async (table) => {
    const cols = await columns(table);
    for (const expected of EXPECTED_COLUMNS[table] ?? []) {
      expect(cols.has(expected)).toBe(true);
    }
  });

  it.each(ALL_TABLES)('%s has RLS enabled AND forced', async (table) => {
    const { enabled, forced } = await rls(table);
    expect(enabled).toBe(true);
    expect(forced).toBe(true);
  });

  it.each(ALL_TABLES)('%s has its tenant-scoped unique index', async (table) => {
    expect(await uniqueOver(table, UNIQUE_COLUMNS[table] ?? [])).toBe(true);
  });

  it.each(NEW_APPEND_ONLY_TABLES)(
    '%s grants fluvo_app SELECT/INSERT but never UPDATE/DELETE (append-only Kassendaten)',
    async (table) => {
      expect(await tablePriv(table, 'SELECT')).toBe(true);
      expect(await tablePriv(table, 'INSERT')).toBe(true);
      expect(await tablePriv(table, 'UPDATE')).toBe(false);
      expect(await tablePriv(table, 'DELETE')).toBe(false);
    },
  );

  it('staff_shifts grants SELECT/INSERT and column-scoped UPDATE (status, ended_at) only, no DELETE', async () => {
    expect(await tablePriv('staff_shifts', 'SELECT')).toBe(true);
    expect(await tablePriv('staff_shifts', 'INSERT')).toBe(true);
    expect(await tablePriv('staff_shifts', 'DELETE')).toBe(false);
    // Nur `status`/`ended_at` sind aenderbar (Schicht schliessen) — keine Kassendaten.
    expect(await colPriv('staff_shifts', 'status')).toBe(true);
    expect(await colPriv('staff_shifts', 'ended_at')).toBe(true);
    expect(await colPriv('staff_shifts', 'started_at')).toBe(false);
    expect(await colPriv('staff_shifts', 'user_id')).toBe(false);
  });

  it('business_day_closings now also grants INSERT (Tagesabschluss writes; still no UPDATE/DELETE)', async () => {
    expect(await tablePriv('business_day_closings', 'SELECT')).toBe(true);
    expect(await tablePriv('business_day_closings', 'INSERT')).toBe(true);
    expect(await tablePriv('business_day_closings', 'UPDATE')).toBe(false);
    expect(await tablePriv('business_day_closings', 'DELETE')).toBe(false);
  });
});

// Laufzeit (fluvo_app): append-only (UPDATE/DELETE → 42501), Zwei-Tenant-Isolation und die
// zusammengesetzten Cross-Tenant-FKs. Seeds als Eigentuemer unter Tenant-Kontext (RLS bleibt aktiv).
describe('AP-024 cash data is append-only and tenant-isolated at runtime (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let orderA: string;
  let orderB: string;
  let shiftA: string;
  let shiftB: string;
  const DATE = '2026-10-08';

  async function seedShift(tenantId: string, orderBusinessDate: string): Promise<string> {
    const shiftId = randomUUID();
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into staff_shifts (id, tenant_id, user_id, device_id, started_at, ended_at, status, business_date)
         values ($1, $2, $3, null, now(), null, 'open', $4::date)`,
        [shiftId, tenantId, randomUUID(), orderBusinessDate],
      );
    });
    return shiftId;
  }

  async function seedCollection(tenantId: string, orderId: string, shiftId: string): Promise<void> {
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into order_collections
           (id, tenant_id, order_id, shift_id, collected_by, cash_cents, voucher_cents,
            collected_at, occurred_at, collected_late)
         values ($1, $2, $3, $4, $5, 2200, 0, now(), now(), false)`,
        [randomUUID(), tenantId, orderId, shiftId, randomUUID()],
      );
    });
  }

  async function seedSettlement(tenantId: string, shiftId: string): Promise<string> {
    const settlementId = randomUUID();
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into cash_settlements
           (id, tenant_id, shift_id, user_id, expected_cash_cents, expected_voucher_cents,
            voucher_count, reported_cash_cents, comment, settled_at, reported_by)
         values ($1, $2, $3, $4, 2200, 0, 0, 2200, null, now(), $4)`,
        [settlementId, tenantId, shiftId, randomUUID()],
      );
    });
    return settlementId;
  }

  async function seedConfirmation(tenantId: string, settlementId: string): Promise<void> {
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into cash_settlement_confirmations
           (id, tenant_id, settlement_id, confirmed_by, self_confirmed, closed_with_discrepancy,
            discrepancy_reason, confirmed_at)
         values ($1, $2, $3, $4, false, false, null, now())`,
        [randomUUID(), tenantId, settlementId, randomUUID()],
      );
    });
  }

  let settlementA: string;
  let settlementB: string;

  beforeAll(async () => {
    app = await connectOrFail(newAppClient());
    migrator = await connectOrFail(newMigratorClient());
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    orderA = await seedOrder(migrator, tenantA.id, randomUUID());
    orderB = await seedOrder(migrator, tenantB.id, randomUUID());
    shiftA = await seedShift(tenantA.id, DATE);
    shiftB = await seedShift(tenantB.id, DATE);
    await seedCollection(tenantA.id, orderA, shiftA);
    await seedCollection(tenantB.id, orderB, shiftB);
    settlementA = await seedSettlement(tenantA.id, shiftA);
    settlementB = await seedSettlement(tenantB.id, shiftB);
    await seedConfirmation(tenantA.id, settlementA);
    await seedConfirmation(tenantB.id, settlementB);
  });

  afterAll(async () => {
    if (app) await app.end().catch(() => {});
    if (migrator) await migrator.end().catch(() => {});
  });

  it('allows INSERT of a collection at runtime (append a Kassierung)', async () => {
    const otherOrder = await seedOrder(migrator, tenantA.id, randomUUID());
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into order_collections
             (id, tenant_id, order_id, shift_id, collected_by, cash_cents, voucher_cents,
              collected_at, occurred_at, collected_late)
           values ($1, $2, $3, $4, $5, 1000, 0, now(), now(), false)`,
          [randomUUID(), tenantA.id, otherOrder, shiftA, randomUUID()],
        ),
      ),
    ).resolves.toBeDefined();
  });

  it('denies UPDATE of a collection at runtime (SQLSTATE 42501 — append-only Kassendaten)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(`update order_collections set cash_cents = 0 where order_id = $1`, [orderA]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies DELETE of a collection at runtime (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(`delete from order_collections where order_id = $1`, [orderA]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('enforces one collection per order (unique tenant_id, order_id -> 23505)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into order_collections
             (id, tenant_id, order_id, shift_id, collected_by, cash_cents, voucher_cents,
              collected_at, occurred_at, collected_late)
           values ($1, $2, $3, $4, $5, 500, 0, now(), now(), false)`,
          [randomUUID(), tenantA.id, orderA, shiftA, randomUUID()],
        ),
      ),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it("denies writing A's collection pointing at B's order (composite FK, 23503)", async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into order_collections
             (id, tenant_id, order_id, shift_id, collected_by, cash_cents, voucher_cents,
              collected_at, occurred_at, collected_late)
           values ($1, $2, $3, $4, $5, 100, 0, now(), now(), false)`,
          [randomUUID(), tenantA.id, orderB, shiftA, randomUUID()],
        ),
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it("denies writing A's settlement pointing at B's shift (composite FK, 23503)", async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into cash_settlements
             (id, tenant_id, shift_id, user_id, expected_cash_cents, expected_voucher_cents,
              voucher_count, reported_cash_cents, comment, settled_at, reported_by)
           values ($1, $2, $3, $4, 0, 0, 0, 0, null, now(), $4)`,
          [randomUUID(), tenantA.id, shiftB, randomUUID()],
        ),
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it("denies writing A's confirmation pointing at B's settlement (composite FK, 23503)", async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into cash_settlement_confirmations
             (id, tenant_id, settlement_id, confirmed_by, self_confirmed, closed_with_discrepancy,
              discrepancy_reason, confirmed_at)
           values ($1, $2, $3, $4, false, false, null, now())`,
          [randomUUID(), tenantA.id, settlementB, randomUUID()],
        ),
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('denies UPDATE/DELETE of a settlement and a confirmation at runtime (42501 — append-only)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(`update cash_settlements set reported_cash_cents = 0 where id = $1`, [
          settlementA,
        ]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(`delete from cash_settlement_confirmations where settlement_id = $1`, [
          settlementA,
        ]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('A sees only its own settlements/confirmations, never B (tenant isolation)', async () => {
    const seen = await runAsTenant(app, tenantA.id, async () => {
      const s = await app.query<{ tenant_id: string }>(`select tenant_id from cash_settlements`);
      const c = await app.query<{ tenant_id: string }>(
        `select tenant_id from cash_settlement_confirmations`,
      );
      return { s: s.rows, c: c.rows };
    });
    expect(seen.s.every((r) => r.tenant_id === tenantA.id)).toBe(true);
    expect(seen.c.every((r) => r.tenant_id === tenantA.id)).toBe(true);
    expect(seen.s.some((r) => r.tenant_id === tenantB.id)).toBe(false);
    expect(seen.c.some((r) => r.tenant_id === tenantB.id)).toBe(false);
  });

  it('A sees only its own collections, never B (tenant isolation)', async () => {
    const rows = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query<{ tenant_id: string }>(`select tenant_id from order_collections`);
      return res.rows;
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.tenant_id === tenantA.id)).toBe(true);
    expect(rows.some((r) => r.tenant_id === tenantB.id)).toBe(false);
  });

  it('allows closing a shift via the column-scoped UPDATE (status, ended_at)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(`update staff_shifts set status = 'closed', ended_at = now() where id = $1`, [
          shiftA,
        ]),
      ),
    ).resolves.toBeDefined();
  });

  it('denies UPDATE of a non-grantable staff_shifts column at runtime (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(`update staff_shifts set started_at = now() where id = $1`, [shiftA]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('B never sees A shifts (tenant isolation on staff_shifts)', async () => {
    const rows = await runAsTenant(app, tenantB.id, async () => {
      const res = await app.query<{ id: string }>(`select id from staff_shifts`);
      return res.rows;
    });
    expect(rows.some((r) => r.id === shiftA)).toBe(false);
  });
});
