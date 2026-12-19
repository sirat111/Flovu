import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';
import { fakeProviderId } from './helpers/seed-voice.js';

// `voice_calls` (Migration 0050): ein Anruf je Zeile, ohne Rufnummer und ohne Transkript (Regel 8), getrennt je
// Restaurant per RLS. Die Anruf-ID ist ueber alle Restaurants eindeutig. Rolle `fluvo_app`, erfundene IDs.

// Genau diese Spalten; eine Spalte fuer Rufnummer, Transkript oder Metadaten waere ein Verstoss gegen Regel 8.
const COLUMNS = [
  'created_at',
  'duration_seconds',
  'ended_at',
  'id',
  // Die angelegte Bestellung (Messvorgabe ADR 0069), keine Personendaten.
  'order_id',
  'outcome',
  'provider',
  'provider_call_id',
  'started_at',
  'tenant_id',
  // Die Entscheidung vor dem Abheben (K28), ohne Rufnummer.
  'webhook_decision',
];

describe('voice_calls structure and tenant isolation (fluvo_app)', () => {
  let migrator: Client;
  let app: Client;
  let a: SeededTenant;
  let b: SeededTenant;
  let callA: string;

  async function insertCall(tenantId: string, callId: string): Promise<void> {
    await runAsTenant(app, tenantId, async () => {
      await app.query(
        `insert into voice_calls (tenant_id, provider, provider_call_id, started_at)
         values ($1, 'retell', $2, '2026-12-01T10:00:00Z')`,
        [tenantId, callId],
      );
    });
  }

  async function callIdsOf(tenantId: string): Promise<string[]> {
    return runAsTenant(app, tenantId, async () => {
      const res = await app.query<{ provider_call_id: string }>(
        'select provider_call_id from voice_calls',
      );
      return res.rows.map((row) => row.provider_call_id);
    });
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    a = await seedTenant(migrator, { name: 'Test-Pizzeria Anrufe A (erfunden)' });
    b = await seedTenant(migrator, { name: 'Test-Pizzeria Anrufe B (erfunden)' });
    callA = fakeProviderId('call_test');
    await insertCall(a.id, callA);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it('has exactly the agreed columns: no phone number, transcript or metadata', async () => {
    const res = await migrator.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'voice_calls' order by column_name`,
    );
    expect(res.rows.map((row) => row.column_name)).toEqual(COLUMNS);
  });

  it('A sees its call, B does not', async () => {
    expect(await callIdsOf(a.id)).toContain(callA);
    expect(await callIdsOf(b.id)).not.toContain(callA);
  });

  it('B cannot change a call of A: the update hits no row', async () => {
    const updated = await runAsTenant(app, b.id, async () => {
      const res = await app.query(
        `update voice_calls set ended_at = now(), duration_seconds = 1 where provider_call_id = $1`,
        [callA],
      );
      return res.rowCount;
    });
    expect(updated).toBe(0);
    const ended = await runAsTenant(app, a.id, async () => {
      const res = await app.query<{ ended_at: Date | null }>(
        'select ended_at from voice_calls where provider_call_id = $1',
        [callA],
      );
      return res.rows[0]?.ended_at;
    });
    expect(ended).toBeNull();
  });

  it('a call id is unique across all restaurants, even when the other row is invisible', async () => {
    await expect(insertCall(b.id, callA)).rejects.toMatchObject({ code: '23505' });
  });

  it('B cannot write a row for A', async () => {
    await expect(
      runAsTenant(app, b.id, async () => {
        await app.query(
          `insert into voice_calls (tenant_id, provider, provider_call_id) values ($1, 'retell', $2)`,
          [a.id, fakeProviderId('call_foreign')],
        );
      }),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('rejects a negative duration, an unknown outcome and a call id outside the provider format', async () => {
    const bad: ReadonlyArray<readonly [string, number | null, string | null]> = [
      [fakeProviderId('call_neg'), -1, null],
      [fakeProviderId('call_out'), null, 'abgebrochen'],
      ['anruf mit leerzeichen', null, null],
    ];
    for (const [callId, duration, outcome] of bad) {
      await expect(
        runAsTenant(app, a.id, async () => {
          await app.query(
            `insert into voice_calls (tenant_id, provider, provider_call_id, duration_seconds, outcome)
             values ($1, 'retell', $2, $3, $4)`,
            [a.id, callId, duration, outcome],
          );
        }),
      ).rejects.toMatchObject({ code: '23514' });
    }
  });

  it('without a tenant, the policy fails loudly (42704) instead of returning rows', async () => {
    const fresh = await connectApp();
    try {
      await expect(fresh.query('select * from voice_calls')).rejects.toMatchObject({
        code: '42704',
      });
    } finally {
      await closeQuietly(fresh);
    }
  });
});

// Der Abgleich der Anrufe sucht je Restaurant die Anrufe ohne Ende nach Beginn (ohne Beginn: Anlage); ein Teilindex
// nur ueber offene Anrufe haelt das klein, auch wenn die Tabelle waechst.
describe('voice_calls: index for the open calls of the call audit', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('indexes open calls by restaurant and begin, only those without end and not rejected', async () => {
    const res = await migrator.query<{ indexdef: string }>(
      `select indexdef from pg_indexes
        where schemaname = 'public' and tablename = 'voice_calls'
          and indexname = 'voice_calls_tenant_open_idx'`,
    );
    expect(res.rows.map((row) => row.indexdef)).toEqual([
      'CREATE INDEX voice_calls_tenant_open_idx ON public.voice_calls USING btree ' +
        '(tenant_id, COALESCE(started_at, created_at)) ' +
        "WHERE ((ended_at IS NULL) AND (webhook_decision IS DISTINCT FROM 'reject'::text))",
    ]);
  });

  it('the search of the call audit can use it', async () => {
    await migrator.query('begin');
    try {
      await migrator.query('set local enable_seqscan = off');
      const res = await migrator.query<{ 'QUERY PLAN': string }>(
        `explain select provider_call_id from voice_calls
          where tenant_id = '00000000-0000-4000-8000-000000000001' and provider = 'retell'
            and ended_at is null and webhook_decision is distinct from 'reject'
            and coalesce(started_at, created_at) >= '2026-12-04T08:00:00Z'::timestamptz
            and coalesce(started_at, created_at) <= '2026-12-04T09:00:00Z'::timestamptz`,
      );
      expect(res.rows.map((row) => row['QUERY PLAN']).join('\n')).toContain(
        'voice_calls_tenant_open_idx',
      );
    } finally {
      await migrator.query('rollback');
    }
  });
});
