import { randomUUID } from 'node:crypto';
import { VOICE_AGENT_SYNC_ERRORS } from '@fluvo/schemas';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedTenant } from './helpers/seed.js';
import {
  fakeFingerprint,
  fakeProviderId,
  seedVoiceAgent,
  seedVoiceAgentSync,
} from './helpers/seed-voice.js';

// Rolle eines Agenten und Abgleich-Stand mit dem Anbieter (Migration 0053), als `fluvo_app` gegen echtes PostgreSQL:
//  - `voice_agents.role`: heute nur `order`, hoechstens ein aktiver Agent je Restaurant und Rolle.
//  - `voice_agent_syncs`: ein Stand je Agent, zusammengesetzter Fremdschluessel auf den Agenten desselben Restaurants,
//    ein Ablauf beim Anbieter gehoert genau einem Stand, nur bekannte Status und Fehlercodes, Sperre nur vollstaendig
//    und nie an einem Stand `retired`, die veroeffentlichten Angaben nur alle zusammen. RLS je Befehl: lesen, anlegen
//    und aendern nur im eigenen Restaurant; `retired` ist endgueltig; geloescht wird nie. Ohne Tenant scheitert jede
//    Policy laut (42704).
// Seeds als `fluvo_migrator` unter dem Tenant der Zeile; erfundene IDs.

interface Context {
  readonly tenantId?: string;
}

// Fuehrt `fn` auf einer frischen `fluvo_app`-Verbindung in einer Transaktion mit den angegebenen, transaktionslokalen
// Variablen aus und rollt danach zurueck, es sei denn, `fn` schliesst selbst ab.
async function inContext<T>(ctx: Context, fn: (c: Client) => Promise<T>): Promise<T> {
  const fresh = await connectApp();
  try {
    await fresh.query('begin');
    try {
      if (ctx.tenantId !== undefined) {
        await fresh.query(`select set_config('app.tenant_id', $1, true)`, [ctx.tenantId]);
      }
      return await fn(fresh);
    } finally {
      await fresh.query('rollback').catch(() => {});
    }
  } finally {
    await fresh.end().catch(() => {});
  }
}

// Schreibt als `fluvo_app` unter dem Tenant und schliesst ab; Ergebnis ist die Zahl der getroffenen Zeilen.
async function writeAs(tenantId: string, statement: string, params: readonly unknown[]) {
  return inContext({ tenantId }, async (c) => {
    const res = await c.query(statement, [...params]);
    await c.query('commit');
    return res.rowCount;
  });
}

const INSERT_SYNC = `insert into voice_agent_syncs
  (tenant_id, voice_agent_id, provider_flow_id, draft_version, template_version, desired_fingerprint)
  values ($1, $2, $3, 0, 1, $4)`;

describe('voice_agents.role (fluvo_app)', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const newTenant = async (label: string) =>
    (await seedTenant(migrator, { name: `Test-Pizzeria Rolle ${label} (erfunden)` })).id;

  it('a new agent has the role order unless another is named', async () => {
    const t = await newTenant('Standard');
    const agent = await seedVoiceAgent(migrator, t);
    const res = await runAsTenant(migrator, t, () =>
      migrator.query<{ role: string }>('select role from voice_agents where id = $1', [agent.id]),
    );
    expect(res.rows).toEqual([{ role: 'order' }]);
  });

  it('rejects a role other than order', async () => {
    const t = await newTenant('Fremd');
    await expect(
      writeAs(
        t,
        `insert into voice_agents (tenant_id, provider, provider_agent_id, role) values ($1, 'retell', $2, 'emergency')`,
        [t, fakeProviderId('agent_role')],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('a restaurant has at most one active agent per role, independent of other restaurants', async () => {
    const t = await newTenant('Einer');
    const other = await newTenant('Anderer');
    await seedVoiceAgent(migrator, t);
    await seedVoiceAgent(migrator, other);
    await expect(
      writeAs(
        t,
        `insert into voice_agents (tenant_id, provider, provider_agent_id) values ($1, 'retell', $2)`,
        [t, fakeProviderId('agent_second')],
      ),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('after a revocation, a new agent of the same role can be registered', async () => {
    const t = await newTenant('Neu');
    const first = await seedVoiceAgent(migrator, t);
    expect(
      await writeAs(t, 'update voice_agents set revoked_at = now() where id = $1', [first.id]),
    ).toBe(1);
    expect(
      await writeAs(
        t,
        `insert into voice_agents (tenant_id, provider, provider_agent_id) values ($1, 'retell', $2)`,
        [t, fakeProviderId('agent_next')],
      ),
    ).toBe(1);
  });

  it('the rule is a partial unique index over the active agents of a restaurant and role', async () => {
    const res = await migrator.query<{ indexdef: string }>(
      `select indexdef from pg_indexes where schemaname = 'public' and tablename = 'voice_agents'`,
    );
    const partial = res.rows.filter(
      (row) =>
        /UNIQUE INDEX/i.test(row.indexdef) &&
        /\(tenant_id, role\)/.test(row.indexdef) &&
        /WHERE \(revoked_at IS NULL\)/i.test(row.indexdef),
    );
    expect(partial).toHaveLength(1);
  });
});

describe('voice_agent_syncs: shape and checks (fluvo_app)', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function tenantWithAgent(label: string): Promise<{ t: string; agent: string }> {
    const t = (await seedTenant(migrator, { name: `Test-Pizzeria Stand ${label} (erfunden)` })).id;
    return { t, agent: (await seedVoiceAgent(migrator, t)).id };
  }

  it('has exactly the columns of the sync state, none for personal data', async () => {
    const res = await migrator.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'voice_agent_syncs' order by column_name`,
    );
    expect(res.rows.map((row) => row.column_name)).toEqual(
      [
        'attempts',
        'change_seq',
        'changed_at',
        'checked_at',
        'created_at',
        'desired_fingerprint',
        'draft_version',
        'hold_count',
        'id',
        'last_error_code',
        'lease_token',
        'lease_until',
        // Zeiten des täglichen Drift-Abgleichs (Migration 0062).
        'live_checked_at',
        'live_pending_since',
        'live_retry_at',
        'next_attempt_at',
        'pending_since',
        'provider_flow_id',
        'published_at',
        'published_fingerprint',
        'published_frame_fingerprint',
        'published_template_version',
        'published_version',
        'reported_at',
        'status',
        'synced_at',
        'synced_fingerprint',
        'template_version',
        'tenant_id',
        'updated_at',
        'voice_agent_id',
      ].sort(),
    );
  });

  it('a new row starts pending, without attempts, error, lease or published version', async () => {
    const { t, agent } = await tenantWithAgent('Neu');
    await writeAs(t, INSERT_SYNC, [
      t,
      agent,
      fakeProviderId('conversation_flow'),
      fakeFingerprint('b'),
    ]);
    const res = await runAsTenant(migrator, t, () =>
      migrator.query(
        `select status, attempts, change_seq::int as change_seq, synced_fingerprint, last_error_code,
                next_attempt_at, lease_until, lease_token, published_version, published_fingerprint,
                published_template_version, published_at
           from voice_agent_syncs where voice_agent_id = $1`,
        [agent],
      ),
    );
    expect(res.rows).toEqual([
      {
        status: 'pending',
        attempts: 0,
        change_seq: 0,
        synced_fingerprint: null,
        last_error_code: null,
        next_attempt_at: null,
        lease_until: null,
        lease_token: null,
        published_version: null,
        published_fingerprint: null,
        published_template_version: null,
        published_at: null,
      },
    ]);
  });

  it('rejects a flow id outside the provider format and an unknown status', async () => {
    const { t, agent } = await tenantWithAgent('Format');
    await expect(
      writeAs(t, INSERT_SYNC, [t, agent, 'flow mit leerzeichen', fakeFingerprint('b')]),
    ).rejects.toMatchObject({ code: '23514' });
    const { id } = await seedVoiceAgentSync(migrator, t, agent);
    await expect(
      writeAs(t, `update voice_agent_syncs set status = 'done' where id = $1`, [id]),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('accepts exactly the known error codes and never a text', async () => {
    const { t, agent } = await tenantWithAgent('Codes');
    const { id } = await seedVoiceAgentSync(migrator, t, agent);
    for (const code of [...VOICE_AGENT_SYNC_ERRORS, null]) {
      expect(
        await writeAs(t, 'update voice_agent_syncs set last_error_code = $2 where id = $1', [
          id,
          code,
        ]),
      ).toBe(1);
    }
    for (const text of ['other', 'API key is missing or invalid.', '']) {
      await expect(
        writeAs(t, 'update voice_agent_syncs set last_error_code = $2 where id = $1', [id, text]),
      ).rejects.toMatchObject({ code: '23514' });
    }
  });

  it('a hold-back count is never negative and starts at zero', async () => {
    const { t, agent } = await tenantWithAgent('Rueckhalt');
    const { id } = await seedVoiceAgentSync(migrator, t, agent);
    expect(
      await writeAs(t, 'update voice_agent_syncs set hold_count = hold_count + 3 where id = $1', [
        id,
      ]),
    ).toBe(1);
    await expect(
      writeAs(t, 'update voice_agent_syncs set hold_count = -1 where id = $1', [id]),
    ).rejects.toMatchObject({ code: '23514' });
    const { t: u, agent: other } = await tenantWithAgent('Rueckhalt neu');
    const fresh = await seedVoiceAgentSync(migrator, u, other);
    expect(
      await writeAs(
        u,
        'update voice_agent_syncs set hold_count = 1 where id = $1 and hold_count = 0',
        [fresh.id],
      ),
    ).toBe(1);
  });

  it('a lease has both its end and its token or neither', async () => {
    const { t, agent } = await tenantWithAgent('Sperre');
    const { id } = await seedVoiceAgentSync(migrator, t, agent);
    await expect(
      writeAs(t, `update voice_agent_syncs set lease_until = now() where id = $1`, [id]),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      writeAs(t, `update voice_agent_syncs set lease_token = 'token-unecht' where id = $1`, [id]),
    ).rejects.toMatchObject({ code: '23514' });
    expect(
      await writeAs(
        t,
        `update voice_agent_syncs set lease_until = now(), lease_token = 'token-unecht' where id = $1`,
        [id],
      ),
    ).toBe(1);
  });

  it('fingerprints are SHA-256 in hex', async () => {
    const { t, agent } = await tenantWithAgent('Abdruck');
    const { id } = await seedVoiceAgentSync(migrator, t, agent);
    for (const column of [
      'desired_fingerprint',
      'synced_fingerprint',
      'published_fingerprint',
      'published_frame_fingerprint',
    ]) {
      await expect(
        writeAs(t, `update voice_agent_syncs set ${column} = 'abc' where id = $1`, [id]),
      ).rejects.toMatchObject({ code: '23514' });
    }
  });

  it('holds one row per agent', async () => {
    const { t, agent } = await tenantWithAgent('Einmal');
    await seedVoiceAgentSync(migrator, t, agent);
    await expect(
      writeAs(t, INSERT_SYNC, [
        t,
        agent,
        fakeProviderId('conversation_flow'),
        fakeFingerprint('b'),
      ]),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('a flow at the provider belongs to one row only, even across restaurants', async () => {
    const a = await tenantWithAgent('Ablauf A');
    const b = await tenantWithAgent('Ablauf B');
    const { providerFlowId } = await seedVoiceAgentSync(migrator, a.t, a.agent);
    await expect(
      writeAs(b.t, INSERT_SYNC, [b.t, b.agent, providerFlowId, fakeFingerprint('b')]),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('the published fields are set all together or not at all', async () => {
    const { t, agent } = await tenantWithAgent('Veroeffentlicht');
    const { id } = await seedVoiceAgentSync(migrator, t, agent);
    for (const assignment of [
      'published_version = 0',
      `published_fingerprint = '${fakeFingerprint('c')}'`,
      `published_frame_fingerprint = '${fakeFingerprint('d')}'`,
      'published_template_version = 1',
      'published_at = now()',
    ]) {
      await expect(
        writeAs(t, `update voice_agent_syncs set ${assignment} where id = $1`, [id]),
      ).rejects.toMatchObject({ code: '23514' });
    }
    expect(
      await writeAs(
        t,
        `update voice_agent_syncs
            set published_version = 0, published_fingerprint = $2, published_frame_fingerprint = $3,
                published_template_version = 1, published_at = now()
          where id = $1`,
        [id, fakeFingerprint('c'), fakeFingerprint('d')],
      ),
    ).toBe(1);
  });

  it('a retired row never holds a lease', async () => {
    const { t, agent } = await tenantWithAgent('Ruhestand Sperre');
    const { id } = await seedVoiceAgentSync(migrator, t, agent);
    await expect(
      writeAs(
        t,
        `update voice_agent_syncs
            set status = 'retired', lease_until = now(), lease_token = 'token-unecht'
          where id = $1`,
        [id],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('a row of A can never point at the agent of B', async () => {
    const a = await tenantWithAgent('FK A');
    const b = await tenantWithAgent('FK B');
    await expect(
      writeAs(a.t, INSERT_SYNC, [
        a.t,
        b.agent,
        fakeProviderId('conversation_flow'),
        fakeFingerprint('b'),
      ]),
    ).rejects.toMatchObject({ code: '23503' });
  });
});

describe('voice_agent_syncs: two restaurants, writes and finality (fluvo_app)', () => {
  let migrator: Client;
  let a: string;
  let b: string;
  let syncA: string;
  let syncB: string;

  async function statusOf(tenantId: string, id: string): Promise<string | undefined> {
    const res = await runAsTenant(migrator, tenantId, () =>
      migrator.query<{ status: string }>('select status from voice_agent_syncs where id = $1', [
        id,
      ]),
    );
    return res.rows[0]?.status;
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = (await seedTenant(migrator, { name: 'Test-Pizzeria Abgleich A (erfunden)' })).id;
    b = (await seedTenant(migrator, { name: 'Test-Pizzeria Abgleich B (erfunden)' })).id;
    syncA = (await seedVoiceAgentSync(migrator, a, (await seedVoiceAgent(migrator, a)).id)).id;
    syncB = (await seedVoiceAgentSync(migrator, b, (await seedVoiceAgent(migrator, b)).id)).id;
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('A sees its own row and never the row of B', async () => {
    const seen = await inContext({ tenantId: a }, async (c) => {
      const res = await c.query<{ id: string }>('select id from voice_agent_syncs');
      return res.rows.map((row) => row.id);
    });
    expect(seen).toContain(syncA);
    expect(seen).not.toContain(syncB);
  });

  it('A cannot create a row for B', async () => {
    const agentB = (
      await seedVoiceAgent(migrator, b, { revokedAt: new Date('2026-11-20T08:00:00.000Z') })
    ).id;
    await expect(
      writeAs(a, INSERT_SYNC, [
        b,
        agentB,
        fakeProviderId('conversation_flow'),
        fakeFingerprint('b'),
      ]),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('A updating the row of B changes nothing', async () => {
    expect(
      await writeAs(a, `update voice_agent_syncs set status = 'pending' where id = $1`, [syncB]),
    ).toBe(0);
    expect(await statusOf(b, syncB)).toBe('synced');
  });

  it('nobody deletes a row, not even the own one', async () => {
    await expect(
      writeAs(a, 'delete from voice_agent_syncs where id = $1', [syncA]),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await statusOf(a, syncA)).toBe('synced');
  });

  it('restaurant, agent and flow of a row stay as they were created', async () => {
    for (const [column, value] of [
      ['tenant_id', b],
      ['voice_agent_id', randomUUID()],
      ['provider_flow_id', fakeProviderId('conversation_flow')],
    ]) {
      await expect(
        writeAs(a, `update voice_agent_syncs set ${column} = $2 where id = $1`, [syncA, value]),
      ).rejects.toMatchObject({ code: '42501' });
    }
  });

  it('retired is final: no later write reaches the row', async () => {
    const t = (await seedTenant(migrator, { name: 'Test-Pizzeria Ruhestand (erfunden)' })).id;
    const { id } = await seedVoiceAgentSync(migrator, t, (await seedVoiceAgent(migrator, t)).id);
    expect(
      await writeAs(t, `update voice_agent_syncs set status = 'retired' where id = $1`, [id]),
    ).toBe(1);
    expect(
      await writeAs(t, `update voice_agent_syncs set status = 'pending' where id = $1`, [id]),
    ).toBe(0);
    expect(await writeAs(t, `update voice_agent_syncs set attempts = 3 where id = $1`, [id])).toBe(
      0,
    );
    expect(await statusOf(t, id)).toBe('retired');
  });

  // Die Lesefreigabe des Takts (Migration 0054) ist eine eigene Policy nur fuer SELECT; Anlegen und Aendern kennen den
  // Scan nicht und bleiben an den Tenant gebunden.
  it('has one policy each for SELECT, INSERT and UPDATE bound to the tenant, and the scan only for SELECT', async () => {
    const res = await migrator.query<{ policyname: string; cmd: string; uses_scan: boolean }>(
      `select policyname, cmd,
              (coalesce(qual, '') || coalesce(with_check, '')) like '%voice_sync_scan%' as uses_scan
         from pg_policies where schemaname = 'public' and tablename = 'voice_agent_syncs'
        order by policyname`,
    );
    expect(res.rows.map((row) => [row.policyname, row.cmd])).toEqual([
      ['tenant_isolation_insert', 'INSERT'],
      ['tenant_isolation_select', 'SELECT'],
      ['tenant_isolation_update', 'UPDATE'],
      ['voice_sync_scan', 'SELECT'],
    ]);
    expect(
      res.rows.filter((row) => row.cmd !== 'SELECT' && row.uses_scan).map((row) => row.policyname),
    ).toEqual([]);
  });

  it('without a tenant, reading fails loudly (42704)', async () => {
    await expect(
      inContext({}, (c) => c.query('select id from voice_agent_syncs')),
    ).rejects.toMatchObject({ code: '42704' });
  });
});
