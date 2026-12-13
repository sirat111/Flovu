import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { randomUUID } from 'node:crypto';
import { seedOrder, seedTenant } from './helpers/seed.js';
import { fakeProviderId, seedDueVoiceSync, seedVoiceAgent } from './helpers/seed-voice.js';

// Stand des Abgleichs der Anrufe je Restaurant (`voice_call_audits`) und die Lesefreigabe seines Rundblicks, als
// `fluvo_app` gegen echtes PostgreSQL:
//  - Eine Zeile je Restaurant, ohne Nummer und ohne Transkript: nur bis wann geprueft ist, wann es wieder faellig ist
//    und wann zuletzt geschrieben wurde.
//  - Unter dem eigenen Tenant lesen, anlegen und die Zeiten fortschreiben; nie die eines anderen Restaurants; nie
//    loeschen.
//  - Mit transaktionslokal gesetztem `app.voice_call_audit_scan = 'on'` und ohne Tenant sind die Staende aller
//    Restaurants und ihre Agenten (`voice_agents`) lesbar, nur per SELECT; ein gesetzter Tenant gewinnt. Ohne beides
//    scheitert das Lesen laut. Der Schalter oeffnet keine andere Tabelle.
// Seeds als `fluvo_migrator` unter dem Tenant der Zeile; erfundene Kennungen.

interface Context {
  readonly tenantId?: string;
  readonly settings?: Readonly<Record<string, string>>;
}

const SCAN = { 'app.voice_call_audit_scan': 'on' } as const;
const T0 = new Date('2026-12-04T09:00:00.000Z');
const LATER = new Date('2026-12-04T15:00:00.000Z');

let migrator: Client;
let a: string;
let b: string;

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

// Schreibt als `fluvo_app` unter dem Tenant und uebernimmt die Aenderung.
async function asApp<T>(tenantId: string, fn: (c: Client) => Promise<T>): Promise<T> {
  const fresh = await connectApp();
  try {
    await fresh.query('begin');
    await fresh.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    const result = await fn(fresh);
    await fresh.query('commit');
    return result;
  } catch (error) {
    await fresh.query('rollback').catch(() => {});
    throw error;
  } finally {
    await fresh.end().catch(() => {});
  }
}

async function ownerRows(tenantId: string): Promise<readonly Record<string, unknown>[]> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<Record<string, unknown>>(
      'select * from voice_call_audits where tenant_id = $1',
      [tenantId],
    );
    return res.rows;
  });
}

beforeAll(async () => {
  migrator = await connectMigrator();
  a = (await seedTenant(migrator, { name: 'Test-Pizzeria Anrufabgleich A (erfunden)' })).id;
  b = (await seedTenant(migrator, { name: 'Test-Pizzeria Anrufabgleich B (erfunden)' })).id;
  await seedVoiceAgent(migrator, a);
  await seedVoiceAgent(migrator, b);
  await asApp(a, (c) =>
    c.query(
      `insert into voice_call_audits (tenant_id, checked_until, due_at, updated_at)
       values ($1, $2, $3, $2)`,
      [a, T0, LATER],
    ),
  );
  await asApp(b, (c) =>
    c.query(
      `insert into voice_call_audits (tenant_id, checked_until, due_at, updated_at)
       values ($1, $2, $3, $2)`,
      [b, T0, LATER],
    ),
  );
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('voice_call_audits: one row per restaurant, only times (fluvo_app)', () => {
  it('has exactly the columns tenant_id, checked_until, due_at, updated_at', async () => {
    const res = await migrator.query<{ column_name: string; data_type: string }>(
      `select column_name, data_type from information_schema.columns
        where table_schema = 'public' and table_name = 'voice_call_audits' order by column_name`,
    );
    expect(res.rows).toEqual([
      { column_name: 'checked_until', data_type: 'timestamp with time zone' },
      // Seit wann der Abgleich laeuft: Ausgangspunkt fuer Rueckstand und Luecke, solange noch nichts geprueft ist.
      { column_name: 'created_at', data_type: 'timestamp with time zone' },
      { column_name: 'due_at', data_type: 'timestamp with time zone' },
      { column_name: 'tenant_id', data_type: 'uuid' },
      { column_name: 'updated_at', data_type: 'timestamp with time zone' },
    ]);
  });

  it('a second row for the same restaurant is refused', async () => {
    await expect(
      asApp(a, (c) =>
        c.query(
          `insert into voice_call_audits (tenant_id, checked_until, due_at, updated_at)
           values ($1, $2, $2, $2)`,
          [a, T0],
        ),
      ),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('A reads only its own row, never the row of B', async () => {
    const seen = await inContext({ tenantId: a }, async (c) => {
      const res = await c.query<{ tenant_id: string }>(
        'select tenant_id from voice_call_audits where tenant_id = any($1::uuid[])',
        [[a, b]],
      );
      return res.rows.map((row) => row.tenant_id);
    });
    expect(seen).toEqual([a]);
  });

  it('A can neither insert a row for B nor change or delete the row of B', async () => {
    const other = (await seedTenant(migrator, { name: 'Test-Pizzeria Anrufabgleich C (erfunden)' }))
      .id;
    await expect(
      asApp(a, (c) =>
        c.query(
          `insert into voice_call_audits (tenant_id, checked_until, due_at, updated_at)
           values ($1, $2, $2, $2)`,
          [other, T0],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    const changed = await asApp(a, async (c) => {
      const res = await c.query('update voice_call_audits set due_at = $2 where tenant_id = $1', [
        b,
        T0,
      ]);
      return res.rowCount;
    });
    expect(changed).toBe(0);
    expect((await ownerRows(b))[0]?.['due_at']).toEqual(LATER);
  });

  it('the runtime role updates the times of its own row, but never deletes it', async () => {
    const changed = await asApp(a, async (c) => {
      const res = await c.query(
        'update voice_call_audits set checked_until = $2, due_at = $2, updated_at = $2 where tenant_id = $1',
        [a, LATER],
      );
      return res.rowCount;
    });
    expect(changed).toBe(1);
    await expect(
      asApp(a, (c) => c.query('delete from voice_call_audits where tenant_id = $1', [a])),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await ownerRows(a)).toHaveLength(1);
  });

  it('the runtime role cannot move a row to another restaurant', async () => {
    await expect(
      asApp(a, (c) =>
        c.query('update voice_call_audits set tenant_id = $2 where tenant_id = $1', [a, b]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('without a tenant and without the scan, reading fails loudly', async () => {
    await expect(
      inContext({}, (c) => c.query('select tenant_id from voice_call_audits')),
    ).rejects.toMatchObject({ code: '42704' });
  });
});

describe('voice_call_audits and voice_agents: read access across restaurants for the call audit', () => {
  async function visible(table: string, ctx: Context): Promise<readonly string[]> {
    return inContext(ctx, async (c) => {
      const res = await c.query<{ tenant_id: string }>(
        `select distinct tenant_id from ${table} where tenant_id = any($1::uuid[]) order by tenant_id`,
        [[a, b]],
      );
      return res.rows.map((row) => row.tenant_id);
    });
  }

  it.each(['voice_call_audits', 'voice_agents'])(
    'with the scan on and no tenant, %s of all restaurants is readable',
    async (table) => {
      expect(await visible(table, { settings: SCAN })).toEqual([a, b].sort());
      expect(await visible(table, { tenantId: '', settings: SCAN })).toEqual([a, b].sort());
    },
  );

  it.each(['voice_call_audits', 'voice_agents'])(
    'a set tenant wins over the scan on %s: only its own rows',
    async (table) => {
      expect(await visible(table, { tenantId: a, settings: SCAN })).toEqual([a]);
    },
  );

  describe('the scan switch opens no other table', () => {
    // Je Tabelle mindestens eine Zeile: Erst an einer Zeile wertet PostgreSQL die Policy aus.
    beforeAll(async () => {
      const c = (await seedTenant(migrator, { name: 'Test-Pizzeria Anrufabgleich C (erfunden)' }))
        .id;
      await seedDueVoiceSync(migrator, c);
      await seedOrder(migrator, c, randomUUID());
      await runAsTenant(migrator, c, async () => {
        const call = await migrator.query<{ id: string }>(
          `insert into voice_calls (tenant_id, provider, provider_call_id) values ($1, 'retell', $2) returning id`,
          [c, fakeProviderId('call_scan_closed')],
        );
        await migrator.query(
          `insert into order_quotes (tenant_id, id, conversation_ref, draft, total_cents, created_at, expires_at)
           values ($1, $2, $3, '{}'::jsonb, 1200, $4, $5)`,
          [c, randomUUID(), call.rows[0]?.id, T0, new Date(T0.getTime() + 600_000)],
        );
      });
    });

    it.each(['voice_calls', 'voice_agent_syncs', 'orders', 'order_quotes', 'tenants'])(
      '%s stays closed without a tenant',
      async (table) => {
        // Ohne Tenant wertet ihre Policy `current_setting('app.tenant_id')` aus und scheitert laut, statt etwas zu zeigen.
        await expect(
          inContext({ settings: SCAN }, (c) => c.query(`select 1 from ${table} limit 1`)),
        ).rejects.toMatchObject({ code: '42704' });
      },
    );
  });

  it('the lookup of a voice agent still works next to the scan', async () => {
    const other = (await seedTenant(migrator, { name: 'Test-Pizzeria Anrufabgleich L (erfunden)' }))
      .id;
    const agent = await seedVoiceAgent(migrator, other);
    const found = await inContext(
      { settings: { 'app.voice_agent_lookup': agent.providerAgentId } },
      async (c) => {
        const res = await c.query<{ tenant_id: string }>('select tenant_id from voice_agents');
        return res.rows.map((row) => row.tenant_id);
      },
    );
    expect(found).toEqual([other]);
  });

  it('the scan never writes, neither the audit rows nor the agents', async () => {
    const before = await ownerRows(b);
    const updated = await inContext({ settings: SCAN }, async (c) => {
      const audits = await c
        .query('update voice_call_audits set due_at = $2 where tenant_id = $1', [b, T0])
        .catch(() => undefined);
      const agents = await c
        .query('update voice_agents set revoked_at = $2 where tenant_id = $1', [b, T0])
        .catch(() => undefined);
      return (audits?.rowCount ?? 0) + (agents?.rowCount ?? 0);
    });
    expect(updated).toBe(0);
    await expect(
      inContext({ settings: SCAN }, (c) =>
        c.query(
          `insert into voice_call_audits (tenant_id, checked_until, due_at, updated_at)
           values ($1, $2, $2, $2)`,
          [b, T0],
        ),
      ),
    ).rejects.toHaveProperty('code');
    expect(await ownerRows(b)).toEqual(before);
  });
});
