import type { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_ROLE } from './helpers/grants.js';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Einen Tagesabschluss wieder oeffnen (ADR 0082): Das Oeffnen ist eine eigene Zeile in `business_day_reopenings`, die auf
// genau einen Abschluss desselben Restaurants verweist; der Abschluss bleibt unberuehrt. Beide Tabellen sind nur
// anfuegbar, auch fuer die Eigentuemer-Rolle (Regel 7). Ein Tag traegt nacheinander mehrere Abschluesse, durchnummeriert
// je Restaurant und Tag (`closing_no`). Eine Zeile, die die vorige Fassung der App ohne Nummer anfuegt, geht weiter
// hinein (Rueckroll, ADR 0082 Punkt 6).
//
// Gegen echtes PostgreSQL: Laufzeitrolle `fluvo_app` fuer das Verhalten, Eigentuemer-Rolle fuer Seeds und fuer den
// Nachweis, dass auch sie nichts aendert. Erfundene Restaurants.

const TABLE = 'business_day_reopenings';
const DATE = '2026-10-06';

async function seedClosing(
  migrator: Client,
  tenantId: string,
  businessDate: string,
  closingNo?: number,
): Promise<string> {
  const id = randomUUID();
  await runAsTenant(migrator, tenantId, async () => {
    // Ohne Nummer so, wie die vorige Fassung der App anfuegt.
    if (closingNo === undefined) {
      await migrator.query(
        `insert into business_day_closings (id, tenant_id, business_date, closed_by, closed_at)
         values ($1, $2, $3::date, $4, now())`,
        [id, tenantId, businessDate, randomUUID()],
      );
    } else {
      await migrator.query(
        `insert into business_day_closings (id, tenant_id, business_date, closing_no, closed_by, closed_at)
         values ($1, $2, $3::date, $4, $5, now())`,
        [id, tenantId, businessDate, closingNo, randomUUID()],
      );
    }
  });
  return id;
}

function insertReopening(
  client: Client,
  contextTenant: string,
  row: {
    readonly tenantId: string;
    readonly closingId: string;
    readonly id?: string;
    readonly reason?: string;
  },
): Promise<unknown> {
  return runAsTenant(client, contextTenant, () =>
    client.query(
      `insert into business_day_reopenings (id, tenant_id, closing_id, reason_code, reopened_by, reopened_at)
       values ($1, $2, $3, $4, $5, now())`,
      [
        row.id ?? randomUUID(),
        row.tenantId,
        row.closingId,
        row.reason ?? 'closed_by_mistake',
        randomUUID(),
      ],
    ),
  );
}

describe('business_day_reopenings: table, rights and row-level security', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('has exactly the columns of a reopening: ids, the closing, the reason code, who and when', async () => {
    const res = await migrator.query<{ column_name: string }>(
      `select column_name::text as column_name from information_schema.columns
        where table_schema = 'public' and table_name = $1
        order by column_name`,
      [TABLE],
    );
    expect(res.rows.map((r) => r.column_name)).toEqual([
      'closing_id',
      'id',
      'reason_code',
      'reopened_at',
      'reopened_by',
      'tenant_id',
    ]);
  });

  it('has RLS enabled and forced, with the policy tenant_isolation', async () => {
    const flags = await migrator.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `select relrowsecurity, relforcerowsecurity from pg_class
        where relname = $1 and relnamespace = 'public'::regnamespace`,
      [TABLE],
    );
    expect(flags.rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
    const policies = await migrator.query<{ policyname: string }>(
      `select policyname::text as policyname from pg_policies
        where schemaname = 'public' and tablename = $1`,
      [TABLE],
    );
    expect(policies.rows.map((r) => r.policyname)).toEqual(['tenant_isolation']);
  });

  it('grants fluvo_app exactly SELECT and INSERT, no column may be updated', async () => {
    const grants = await migrator.query<{ privilege_type: string }>(
      `select privilege_type::text as privilege_type from information_schema.role_table_grants
        where table_schema = 'public' and table_name = $1 and grantee = $2
        order by privilege_type`,
      [TABLE, APP_ROLE],
    );
    expect(grants.rows.map((r) => r.privilege_type)).toEqual(['INSERT', 'SELECT']);
    const columnUpdate = await migrator.query<{ has: boolean }>(
      `select has_any_column_privilege($1, $2, 'UPDATE') as has`,
      [APP_ROLE, `public.${TABLE}`],
    );
    expect(columnUpdate.rows[0]?.has).toBe(false);
  });

  it('is guarded by the append-only trigger also used for the closings', async () => {
    const res = await migrator.query<{ proname: string }>(
      `select p.proname::text as proname
         from pg_trigger t join pg_proc p on p.oid = t.tgfoid
        where t.tgrelid = 'public.business_day_reopenings'::regclass and not t.tgisinternal`,
    );
    expect(res.rows.map((r) => r.proname)).toEqual(['evidence_append_only']);
  });
});

describe('business_day_reopenings at runtime (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let closingA: string;
  let closingB: string;
  const reopeningA = randomUUID();

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria Oeffnen A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria Oeffnen B (erfunden)' });
    closingA = await seedClosing(migrator, tenantA.id, DATE);
    closingB = await seedClosing(migrator, tenantB.id, DATE);
    await insertReopening(app, tenantA.id, {
      tenantId: tenantA.id,
      closingId: closingA,
      id: reopeningA,
    });
    await insertReopening(app, tenantB.id, { tenantId: tenantB.id, closingId: closingB });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it('reopens a closing at most once (SQLSTATE 23505)', async () => {
    await expect(
      insertReopening(app, tenantA.id, { tenantId: tenantA.id, closingId: closingA }),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('never refers to a closing of another restaurant or to none (SQLSTATE 23503)', async () => {
    const freshDay = await seedClosing(migrator, tenantA.id, '2026-10-01');
    // Die eigene, noch nicht geoeffnete Zeile geht; dieselbe Kennung unter fremdem Verweis nicht.
    await expect(
      insertReopening(app, tenantA.id, { tenantId: tenantA.id, closingId: closingB }),
    ).rejects.toMatchObject({ code: '23503' });
    await expect(
      insertReopening(app, tenantA.id, { tenantId: tenantA.id, closingId: randomUUID() }),
    ).rejects.toMatchObject({ code: '23503' });
    await expect(
      insertReopening(app, tenantA.id, { tenantId: tenantA.id, closingId: freshDay }),
    ).resolves.toBeDefined();
  });

  it('takes a reason code only, never free text (SQLSTATE 23514)', async () => {
    const day = await seedClosing(migrator, tenantA.id, '2026-10-03');
    for (const reason of ['', 'Gast Mustermann rief an', 'a'.repeat(41)]) {
      await expect(
        insertReopening(app, tenantA.id, { tenantId: tenantA.id, closingId: day, reason }),
      ).rejects.toMatchObject({ code: '23514' });
    }
    await expect(
      insertReopening(app, tenantA.id, {
        tenantId: tenantA.id,
        closingId: day,
        reason: 'more_orders',
      }),
    ).resolves.toBeDefined();
  });

  it('never writes a row for another restaurant (RLS, SQLSTATE 42501)', async () => {
    const otherDay = await seedClosing(migrator, tenantB.id, '2026-10-02');
    await expect(
      insertReopening(app, tenantA.id, { tenantId: tenantB.id, closingId: otherDay }),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies UPDATE and DELETE to fluvo_app (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(`update business_day_reopenings set reason_code = 'other' where id = $1`, [
          reopeningA,
        ]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(`delete from business_day_reopenings where id = $1`, [reopeningA]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('refuses UPDATE, DELETE and TRUNCATE even to its owner, naming only table and operation', async () => {
    const attempt = async (statement: string): Promise<unknown> => {
      await migrator.query('begin');
      try {
        await migrator.query(`select set_config('app.tenant_id', $1, true)`, [tenantA.id]);
        await migrator.query(statement);
        return { code: undefined };
      } catch (error) {
        return error;
      } finally {
        await migrator.query('rollback');
      }
    };
    expect(await attempt(`update business_day_reopenings set reason_code = 'other'`)).toMatchObject(
      { code: '23001', message: 'business_day_reopenings is append-only: UPDATE refused' },
    );
    expect(await attempt(`delete from business_day_reopenings`)).toMatchObject({
      code: '23001',
      message: 'business_day_reopenings is append-only: DELETE refused',
    });
    expect(await attempt(`truncate business_day_reopenings`)).toMatchObject({
      code: '23001',
      message: 'business_day_reopenings is append-only: TRUNCATE refused',
    });
    const kept = await runAsTenant(migrator, tenantA.id, () =>
      migrator.query<{ reason_code: string }>(
        `select reason_code from business_day_reopenings where id = $1`,
        [reopeningA],
      ),
    );
    expect(kept.rows).toEqual([{ reason_code: 'closed_by_mistake' }]);
  });

  it('A sees only its own reopenings, never one of B', async () => {
    const rows = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query<{ tenant_id: string; closing_id: string }>(
        `select tenant_id, closing_id from business_day_reopenings`,
      );
      return res.rows;
    });
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows.every((r) => r.tenant_id === tenantA.id)).toBe(true);
    expect(rows.some((r) => r.closing_id === closingB)).toBe(false);
  });

  it('yields nothing without a tenant context (fresh connection, SQLSTATE 42704)', async () => {
    const fresh = await connectApp();
    try {
      await expect(
        fresh.query(`select count(*) from business_day_reopenings`),
      ).rejects.toMatchObject({ code: '42704' });
    } finally {
      await fresh.end().catch(() => {});
    }
  });
});

describe('business_day_closings numbers the closings of a day', () => {
  let app: Client;
  let migrator: Client;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  async function closingNos(tenantId: string, businessDate: string): Promise<number[]> {
    return runAsTenant(app, tenantId, async () => {
      const res = await app.query<{ closing_no: number }>(
        `select closing_no from business_day_closings where business_date = $1::date
          order by closing_no`,
        [businessDate],
      );
      return res.rows.map((r) => r.closing_no);
    });
  }

  function closeAsApp(tenantId: string, businessDate: string, closingNo: number): Promise<unknown> {
    return runAsTenant(app, tenantId, () =>
      app.query(
        `insert into business_day_closings (id, tenant_id, business_date, closing_no, closed_by, closed_at)
         values ($1, $2, $3::date, $4, $5, now())`,
        [randomUUID(), tenantId, businessDate, closingNo, randomUUID()],
      ),
    );
  }

  it('has the column closing_no, an integer, not null, 1 by default', async () => {
    const res = await migrator.query<{
      data_type: string;
      is_nullable: string;
      column_default: string | null;
    }>(
      `select data_type::text as data_type, is_nullable::text as is_nullable,
              column_default::text as column_default
         from information_schema.columns
        where table_schema = 'public' and table_name = 'business_day_closings'
          and column_name = 'closing_no'`,
    );
    expect(res.rows).toEqual([{ data_type: 'integer', is_nullable: 'NO', column_default: '1' }]);
  });

  it('gives a closing written without a number (the previous version of the app) the number 1', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Altbestand (erfunden)' });
    await seedClosing(migrator, tenant.id, DATE);
    expect(await closingNos(tenant.id, DATE)).toEqual([1]);
  });

  it('takes a second closing of the same day under the next number, as fluvo_app', async () => {
    const tenant = await seedTenant(migrator, {
      name: 'Test-Pizzeria Zweiter Abschluss (erfunden)',
    });
    await seedClosing(migrator, tenant.id, DATE);
    await expect(closeAsApp(tenant.id, DATE, 2)).resolves.toBeDefined();
    expect(await closingNos(tenant.id, DATE)).toEqual([1, 2]);
  });

  it('never takes the same number twice for one day (SQLSTATE 23505)', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Doppelte Nummer (erfunden)' });
    await seedClosing(migrator, tenant.id, DATE);
    await expect(closeAsApp(tenant.id, DATE, 1)).rejects.toMatchObject({ code: '23505' });
    await seedClosing(migrator, tenant.id, DATE, 2);
    await expect(closeAsApp(tenant.id, DATE, 2)).rejects.toMatchObject({ code: '23505' });
    // Ohne Nummer ist es die 1 und damit ebenfalls doppelt: Die vorige Fassung fuegt keinen zweiten Abschluss an.
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(
          `insert into business_day_closings (id, tenant_id, business_date, closed_by, closed_at)
           values ($1, $2, $3::date, $4, now())`,
          [randomUUID(), tenant.id, DATE, randomUUID()],
        ),
      ),
    ).rejects.toMatchObject({ code: '23505' });
    expect(await closingNos(tenant.id, DATE)).toEqual([1, 2]);
  });

  it('numbers per restaurant: two restaurants each have their closing number 1 of the same day', async () => {
    const a = await seedTenant(migrator, { name: 'Test-Pizzeria Nummer A (erfunden)' });
    const b = await seedTenant(migrator, { name: 'Test-Pizzeria Nummer B (erfunden)' });
    await expect(closeAsApp(a.id, DATE, 1)).resolves.toBeDefined();
    await expect(closeAsApp(b.id, DATE, 1)).resolves.toBeDefined();
    expect(await closingNos(a.id, DATE)).toEqual([1]);
    expect(await closingNos(b.id, DATE)).toEqual([1]);
  });
});
