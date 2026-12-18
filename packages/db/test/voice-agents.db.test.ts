import { resolveVoiceAgent } from '@fluvo/db';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';
import { fakeProviderId, seedVoiceAgent } from './helpers/seed-voice.js';

// Zuordnung eines Anrufs zum Restaurant ueber die Agent-ID des Anbieters (Migration 0050), bevor ein Tenant gesetzt
// ist, ohne Rolle mit erhoehten Rechten. Ohne Tenant und mit gesetztem `app.voice_agent_lookup` ist genau die Zeile
// dieser Agent-ID lesbar, sonst nichts; mit gesetztem Tenant gilt immer der Tenant. Der Lookup-Modus schreibt nie.
// Widerrufen zaehlt wie unbekannt. Rolle `fluvo_app`, erfundene IDs.

const REVOKED_AT = new Date('2026-11-15T08:00:00.000Z');

describe('resolveVoiceAgent — agent id of the provider to restaurant, before a tenant is set', () => {
  let migrator: Client;
  let a: SeededTenant;
  let b: SeededTenant;
  let agentA: string;
  let agentB: string;
  let revokedA: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedTenant(migrator, { name: 'Test-Pizzeria Telefon A (erfunden)' });
    b = await seedTenant(migrator, { name: 'Test-Pizzeria Telefon B (erfunden)' });
    agentA = (await seedVoiceAgent(migrator, a.id)).providerAgentId;
    agentB = (await seedVoiceAgent(migrator, b.id)).providerAgentId;
    revokedA = (await seedVoiceAgent(migrator, a.id, { revokedAt: REVOKED_AT })).providerAgentId;
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('resolves each agent to exactly its own restaurant', async () => {
    expect(await resolveVoiceAgent('retell', agentA)).toEqual({ tenant_id: a.id, role: 'order' });
    expect(await resolveVoiceAgent('retell', agentB)).toEqual({ tenant_id: b.id, role: 'order' });
  });

  it('returns null for an unknown agent', async () => {
    expect(await resolveVoiceAgent('retell', fakeProviderId('agent_unknown'))).toBeNull();
  });

  it('returns null for a revoked agent, like an unknown one', async () => {
    expect(await resolveVoiceAgent('retell', revokedA)).toBeNull();
  });

  it('returns null for an id that no provider could issue, without a query error', async () => {
    for (const id of [
      '',
      'agent mit leerzeichen',
      'agent%',
      `a${'x'.repeat(128)}`,
      "x' or '1'='1",
    ]) {
      expect(await resolveVoiceAgent('retell', id)).toBeNull();
    }
  });

  it('finds an agent only by its exact id, not by a prefix or another case', async () => {
    expect(await resolveVoiceAgent('retell', agentA.slice(0, -1))).toBeNull();
    expect(await resolveVoiceAgent('retell', agentA.toUpperCase())).toBeNull();
  });
});

describe('voice_agents lookup mode (RLS, fluvo_app)', () => {
  let migrator: Client;
  let a: SeededTenant;
  let b: SeededTenant;
  let agentA: string;
  let agentB: string;

  // Fuehrt `fn` auf einer frischen Verbindung mit den angegebenen, transaktionslokalen Variablen aus.
  async function inContext<T>(
    opts: { readonly tenantId?: string; readonly lookup?: string },
    fn: (c: Client) => Promise<T>,
  ): Promise<T> {
    const fresh = await connectApp();
    try {
      await fresh.query('begin');
      try {
        if (opts.tenantId !== undefined) {
          await fresh.query(`select set_config('app.tenant_id', $1, true)`, [opts.tenantId]);
        }
        if (opts.lookup !== undefined) {
          await fresh.query(`select set_config('app.voice_agent_lookup', $1, true)`, [opts.lookup]);
        }
        return await fn(fresh);
      } finally {
        await fresh.query('rollback').catch(() => {});
      }
    } finally {
      await fresh.end().catch(() => {});
    }
  }

  async function visibleAgentIds(c: Client): Promise<string[]> {
    const res = await c.query<{ provider_agent_id: string }>(
      'select provider_agent_id from voice_agents order by provider_agent_id',
    );
    return res.rows.map((row) => row.provider_agent_id);
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedTenant(migrator, { name: 'Test-Pizzeria Lookup A (erfunden)' });
    b = await seedTenant(migrator, { name: 'Test-Pizzeria Lookup B (erfunden)' });
    agentA = (await seedVoiceAgent(migrator, a.id)).providerAgentId;
    agentB = (await seedVoiceAgent(migrator, b.id)).providerAgentId;
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('without a tenant, the lookup value opens exactly the one row of that agent', async () => {
    expect(await inContext({ lookup: agentA }, visibleAgentIds)).toEqual([agentA]);
    expect(await inContext({ lookup: agentB }, visibleAgentIds)).toEqual([agentB]);
  });

  it('without a tenant, an unknown lookup value opens nothing', async () => {
    expect(await inContext({ lookup: fakeProviderId('agent_unknown') }, visibleAgentIds)).toEqual(
      [],
    );
  });

  it('with a tenant set, the tenant wins: B never sees the agent of A through the lookup value', async () => {
    const seen = await inContext({ tenantId: b.id, lookup: agentA }, visibleAgentIds);
    expect(seen).not.toContain(agentA);
    expect(seen).toContain(agentB);
  });

  it('with a tenant set, only that tenant’s agents are visible', async () => {
    const seen = await inContext({ tenantId: a.id }, visibleAgentIds);
    expect(seen).toContain(agentA);
    expect(seen).not.toContain(agentB);
  });

  it('without tenant and lookup, the policy fails loudly (42704) instead of returning rows', async () => {
    await expect(inContext({}, visibleAgentIds)).rejects.toMatchObject({ code: '42704' });
  });

  it('the lookup mode never writes: no revoke and no insert', async () => {
    await expect(
      inContext({ lookup: agentA }, (c) =>
        c.query('update voice_agents set revoked_at = now() where provider_agent_id = $1', [
          agentA,
        ]),
      ),
    ).rejects.toMatchObject({ code: '42704' });
    await expect(
      inContext({ lookup: agentA }, (c) =>
        c.query(
          `insert into voice_agents (tenant_id, provider, provider_agent_id) values ($1, 'retell', $2)`,
          [a.id, fakeProviderId('agent_new')],
        ),
      ),
    ).rejects.toMatchObject({ code: '42704' });
    expect(await resolveRow(migrator, a.id, agentA)).toEqual({ revoked: false });
  });

  it('the lookup value opens rows only through a policy for SELECT, never for writing', async () => {
    const res = await migrator.query<{ cmd: string; uses_lookup: boolean }>(
      `select cmd,
              (coalesce(qual, '') || coalesce(with_check, '')) like '%voice_agent_lookup%'
                as uses_lookup
         from pg_policies where schemaname = 'public' and tablename = 'voice_agents'`,
    );
    const withLookup = res.rows.filter((row) => row.uses_lookup).map((row) => row.cmd);
    expect(withLookup).toEqual(['SELECT']);
    // Zwei fuer SELECT: der Tenant mit dem Lookup-Zweig und der Rundblick des Abgleichs der Anrufe (Migration 0062).
    // Fuer DELETE gibt es keine.
    expect(res.rows.map((row) => row.cmd).sort()).toEqual(['INSERT', 'SELECT', 'SELECT', 'UPDATE']);
  });

  // Je Restaurant und Rolle ist hoechstens ein Agent aktiv (Migration 0053): Tests mit einem weiteren aktiven Agenten
  // bekommen ein eigenes Restaurant.
  const freshTenant = async (label: string): Promise<string> =>
    (await seedTenant(migrator, { name: `Test-Pizzeria Lookup ${label} (erfunden)` })).id;

  it('a revocation is final: a tenant can revoke its agent but never undo it', async () => {
    const owner = await freshTenant('Endgueltig');
    const agent = (await seedVoiceAgent(migrator, owner)).providerAgentId;
    const revoked = await inContext({ tenantId: owner }, async (c) => {
      const res = await c.query(
        'update voice_agents set revoked_at = now() where provider_agent_id = $1',
        [agent],
      );
      await c.query('commit');
      return res.rowCount;
    });
    expect(revoked).toBe(1);
    // Ein widerrufener Agent ist fuer UPDATE unsichtbar: Zuruecksetzen trifft keine Zeile.
    const undone = await inContext({ tenantId: owner }, async (c) => {
      const res = await c.query(
        'update voice_agents set revoked_at = null where provider_agent_id = $1',
        [agent],
      );
      return res.rowCount;
    });
    expect(undone).toBe(0);
    expect(await resolveRow(migrator, owner, agent)).toEqual({ revoked: true });
  });

  it('an active agent cannot be set to "not revoked" either: the check fails loudly', async () => {
    const owner = await freshTenant('Aktiv');
    const agent = (await seedVoiceAgent(migrator, owner)).providerAgentId;
    await expect(
      inContext({ tenantId: owner }, (c) =>
        c.query('update voice_agents set revoked_at = null where provider_agent_id = $1', [agent]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('revoking again keeps the time of the first revocation', async () => {
    const first = new Date('2026-11-20T08:00:00.000Z');
    const agent = (await seedVoiceAgent(migrator, a.id, { revokedAt: first })).providerAgentId;
    const touched = await inContext({ tenantId: a.id }, async (c) => {
      const res = await c.query(
        'update voice_agents set revoked_at = now() where provider_agent_id = $1',
        [agent],
      );
      await c.query('commit');
      return res.rowCount;
    });
    expect(touched).toBe(0);
    const res = await runAsTenant(migrator, a.id, () =>
      migrator.query<{ revoked_at: Date }>(
        'select revoked_at from voice_agents where provider_agent_id = $1',
        [agent],
      ),
    );
    expect(res.rows[0]?.revoked_at).toEqual(first);
  });

  it('a tenant cannot register an agent for another tenant', async () => {
    await expect(
      inContext({ tenantId: a.id }, (c) =>
        c.query(
          `insert into voice_agents (tenant_id, provider, provider_agent_id) values ($1, 'retell', $2)`,
          [b.id, fakeProviderId('agent_foreign')],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('an agent id is unique across all restaurants, even when the other row is invisible', async () => {
    await expect(
      inContext({ tenantId: b.id }, (c) =>
        c.query(
          `insert into voice_agents (tenant_id, provider, provider_agent_id) values ($1, 'retell', $2)`,
          [b.id, agentA],
        ),
      ),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('rejects an agent id outside the provider format and an unknown provider', async () => {
    await expect(
      inContext({ tenantId: a.id }, (c) =>
        c.query(
          `insert into voice_agents (tenant_id, provider, provider_agent_id) values ($1, 'retell', 'mit leerzeichen')`,
          [a.id],
        ),
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      inContext({ tenantId: a.id }, (c) =>
        c.query(
          `insert into voice_agents (tenant_id, provider, provider_agent_id) values ($1, 'vapi', $2)`,
          [a.id, fakeProviderId('agent_other')],
        ),
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});

async function resolveRow(
  migrator: Client,
  tenantId: string,
  agentId: string,
): Promise<{ readonly revoked: boolean } | undefined> {
  await migrator.query('begin');
  try {
    await migrator.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    const res = await migrator.query<{ revoked: boolean }>(
      'select (revoked_at is not null) as revoked from voice_agents where provider_agent_id = $1',
      [agentId],
    );
    await migrator.query('commit');
    return res.rows[0];
  } catch (error) {
    await migrator.query('rollback').catch(() => {});
    throw error;
  }
}
