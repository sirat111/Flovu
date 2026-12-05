import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedTenant } from './helpers/seed.js';
import { seedDueVoiceSync } from './helpers/seed-voice.js';

// Lesefreigabe des Abgleich-Takts ueber alle Restaurants (Migration 0054, ADR 0068 Punkt 5, Muster 0035), als
// `fluvo_app` gegen echtes PostgreSQL:
//  - Mit transaktionslokal gesetztem `app.voice_sync_scan = 'on'` und ohne Tenant sind die Abgleich-Staende aller
//    Restaurants lesbar, nie ein `retired`, und nur per SELECT: Der Scan schreibt nie.
//  - Ein gesetzter Tenant gewinnt: dann gilt immer `tenant_id = …`. Ein leerer `app.tenant_id` zaehlt als nicht gesetzt.
//  - Ohne Tenant und ohne Scan scheitert das Lesen laut. Fremde Schalter anderer Rundblicke oeffnen die Tabelle nicht.
//  - `reported_at` haelt fest, wann ein aufgegebener Abgleich zuletzt gemeldet wurde.
// Seeds als `fluvo_migrator` unter dem Tenant der Zeile; erfundene IDs.

interface Context {
  readonly tenantId?: string;
  readonly settings?: Readonly<Record<string, string>>;
}

// Fuehrt `fn` auf einer frischen `fluvo_app`-Verbindung in einer Transaktion mit den angegebenen, transaktionslokalen
// Variablen aus und rollt danach zurueck.
async function inContext<T>(ctx: Context, fn: (c: Client) => Promise<T>): Promise<T> {
  const fresh = await connectApp();
  try {
    await fresh.query('begin');
    try {
      if (ctx.tenantId !== undefined) {
        await fresh.query(`select set_config('app.tenant_id', $1, true)`, [ctx.tenantId]);
      }
      for (const [name, value] of Object.entries(ctx.settings ?? {})) {
        await fresh.query(`select set_config($1, $2, true)`, [name, value]);
      }
      return await fn(fresh);
    } finally {
      await fresh.query('rollback').catch(() => {});
    }
  } finally {
    await fresh.end().catch(() => {});
  }
}

const SCAN = { 'app.voice_sync_scan': 'on' } as const;

describe('voice_agent_syncs: read access across restaurants for the sync timer (fluvo_app)', () => {
  let migrator: Client;
  let a: string;
  let b: string;
  let retired: string;

  async function tenantIdsVisible(ctx: Context): Promise<readonly string[]> {
    return inContext(ctx, async (c) => {
      const res = await c.query<{ tenant_id: string }>(
        `select tenant_id from voice_agent_syncs where tenant_id = any($1::uuid[]) order by tenant_id`,
        [[a, b, retired]],
      );
      return res.rows.map((row) => row.tenant_id);
    });
  }

  async function ownerRow(tenantId: string): Promise<Record<string, unknown> | undefined> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<Record<string, unknown>>(
        'select * from voice_agent_syncs where tenant_id = $1',
        [tenantId],
      );
      return res.rows[0];
    });
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = (await seedTenant(migrator, { name: 'Test-Pizzeria Rundblick A (erfunden)' })).id;
    b = (await seedTenant(migrator, { name: 'Test-Pizzeria Rundblick B (erfunden)' })).id;
    retired = (await seedTenant(migrator, { name: 'Test-Pizzeria Rundblick R (erfunden)' })).id;
    await seedDueVoiceSync(migrator, a, { status: 'pending' });
    await seedDueVoiceSync(migrator, b, { status: 'synced' });
    await seedDueVoiceSync(migrator, retired, { status: 'retired' });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('has a policy voice_sync_scan for SELECT only', async () => {
    const res = await migrator.query<{ policyname: string; cmd: string }>(
      `select policyname, cmd from pg_policies
        where schemaname = 'public' and tablename = 'voice_agent_syncs' and policyname = 'voice_sync_scan'`,
    );
    expect(res.rows).toEqual([{ policyname: 'voice_sync_scan', cmd: 'SELECT' }]);
  });

  it('with the scan on and no tenant, the rows of all restaurants are readable, but never a retired one', async () => {
    expect(await tenantIdsVisible({ settings: SCAN })).toEqual([a, b].sort());
  });

  it('an empty tenant counts as not set: the scan reads the same', async () => {
    expect(await tenantIdsVisible({ tenantId: '', settings: SCAN })).toEqual([a, b].sort());
  });

  it('a set tenant wins over the scan: only its own row', async () => {
    expect(await tenantIdsVisible({ tenantId: a, settings: SCAN })).toEqual([a]);
    expect(await tenantIdsVisible({ tenantId: retired, settings: SCAN })).toEqual([retired]);
  });

  it('without a tenant and without the scan, reading fails loudly', async () => {
    await expect(tenantIdsVisible({})).rejects.toMatchObject({ code: '42704' });
    await expect(tenantIdsVisible({ tenantId: '' })).rejects.toMatchObject({ code: '22P02' });
  });

  it('a scan switched off with another value opens nothing', async () => {
    await expect(
      tenantIdsVisible({ settings: { 'app.voice_sync_scan': 'off' } }),
    ).rejects.toHaveProperty('code');
  });

  it.each(['app.dispatch_scan', 'app.retention_scan', 'app.voice_agent_lookup'])(
    'the switch %s of another lookup does not open the table',
    async (name) => {
      // Entweder scheitert das Lesen laut oder es zeigt nichts; nie eine Zeile.
      const visible = await tenantIdsVisible({ settings: { [name]: 'on' } }).catch(
        (): readonly string[] => [],
      );
      expect(visible).toEqual([]);
    },
  );

  it.each(['voice_agents', 'orders', 'menu_items', 'tenants'])(
    'the scan switch opens no other table: %s stays closed without a tenant',
    async (table) => {
      // Entweder scheitert das Lesen laut oder es zeigt nichts; nie eine Zeile.
      const rows = await inContext({ settings: SCAN }, async (c) => {
        const res = await c.query(`select 1 from ${table} limit 1`);
        return res.rowCount ?? 0;
      }).catch(() => 0);
      expect(rows).toBe(0);
      await expect(
        inContext({}, (c) => c.query(`select 1 from ${table} limit 1`)),
      ).rejects.toHaveProperty('code');
    },
  );

  it('the scan never writes: no update, no insert, the rows stay as they were', async () => {
    const before = await ownerRow(a);
    const updated = await inContext({ settings: SCAN }, async (c) => {
      const res = await c
        .query(`update voice_agent_syncs set attempts = 5 where tenant_id = $1`, [a])
        .catch(() => undefined);
      return res?.rowCount ?? 0;
    });
    expect(updated).toBe(0);
    await expect(
      inContext({ settings: SCAN }, async (c) => {
        await c.query(
          `insert into voice_agent_syncs
             (tenant_id, voice_agent_id, provider_flow_id, draft_version, template_version, desired_fingerprint)
           select tenant_id, voice_agent_id, 'conversation_flow_scan_write', 0, 1, desired_fingerprint
             from voice_agent_syncs where tenant_id = $1`,
          [a],
        );
        await c.query('commit');
      }),
    ).rejects.toHaveProperty('code');
    expect(await ownerRow(a)).toEqual(before);
  });

  it('keeps when a given-up sync was last reported: reported_at, a time that the runtime role may update', async () => {
    const res = await migrator.query<{
      data_type: string;
      is_nullable: string;
      updatable: boolean;
    }>(
      `select data_type, is_nullable,
              has_column_privilege('fluvo_app', 'public.voice_agent_syncs', 'reported_at', 'UPDATE') as updatable
         from information_schema.columns
        where table_schema = 'public' and table_name = 'voice_agent_syncs' and column_name = 'reported_at'`,
    );
    expect(res.rows).toEqual([
      { data_type: 'timestamp with time zone', is_nullable: 'YES', updatable: true },
    ]);
  });
});
