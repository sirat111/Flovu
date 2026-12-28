import { readLiveVoiceAgents, resolveVoiceAgent, withTenant } from '@fluvo/db';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator } from './helpers/db-clients.js';
import { seedTenant } from './helpers/seed.js';
import { fakeProviderId, seedVoiceAgent, seedVoiceAgentSync } from './helpers/seed-voice.js';

// Der Notfall-Agent als zweite Rolle in `voice_agents` (`fallback`): Er haengt fest an jeder Nummer, der Server ordnet
// ueber ihn das Restaurant zu, und seine Minuten gehen nicht verloren ([FEST 21]). Je Restaurant und Rolle hoechstens
// einer aktiv. Die aktiven Agenten samt veroeffentlichter Version liest der Server danach unter dem Tenant, nie im
// Lookup-Modus. Rolle `fluvo_app`, erfundene IDs.

const REVOKED_AT = new Date('2026-11-15T08:00:00.000Z');

let migrator: Client;

const freshTenant = async (label: string): Promise<string> =>
  (await seedTenant(migrator, { name: `Test-Pizzeria Notfall ${label} (erfunden)` })).id;

// Ein Agent, angelegt als `fluvo_app` unter dem Tenant `asTenant`.
async function insertAsApp(asTenant: string, tenantId: string, role: string): Promise<void> {
  const app = await connectApp();
  try {
    await app.query('begin');
    try {
      await app.query(`select set_config('app.tenant_id', $1, true)`, [asTenant]);
      await app.query(
        `insert into voice_agents (tenant_id, provider, provider_agent_id, role)
         values ($1, 'retell', $2, $3)`,
        [tenantId, fakeProviderId('agent_role'), role],
      );
      await app.query('commit');
    } catch (error) {
      await app.query('rollback').catch(() => {});
      throw error;
    }
  } finally {
    await app.end().catch(() => {});
  }
}

beforeAll(async () => {
  migrator = await connectMigrator();
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('voice_agents.role fallback (fluvo_app)', () => {
  it('a restaurant can have an active order agent and an active fallback agent', async () => {
    const t = await freshTenant('Beide');
    await insertAsApp(t, t, 'order');
    await expect(insertAsApp(t, t, 'fallback')).resolves.toBeUndefined();
  });

  it('a second active fallback agent of the same restaurant fails', async () => {
    const t = await freshTenant('Zweiter');
    await insertAsApp(t, t, 'fallback');
    await expect(insertAsApp(t, t, 'fallback')).rejects.toMatchObject({ code: '23505' });
  });

  it('another restaurant has its own fallback agent', async () => {
    const a = await freshTenant('Eigen A');
    const b = await freshTenant('Eigen B');
    await insertAsApp(a, a, 'fallback');
    await expect(insertAsApp(b, b, 'fallback')).resolves.toBeUndefined();
  });

  it('after a revocation a new fallback agent can be registered', async () => {
    const t = await freshTenant('Nachfolger');
    await seedVoiceAgent(migrator, t, { role: 'fallback', revokedAt: REVOKED_AT });
    await expect(insertAsApp(t, t, 'fallback')).resolves.toBeUndefined();
  });

  it('a restaurant cannot register a fallback agent for another restaurant', async () => {
    const a = await freshTenant('Fremd A');
    const b = await freshTenant('Fremd B');
    await expect(insertAsApp(a, b, 'fallback')).rejects.toMatchObject({ code: '42501' });
  });

  it('other roles stay rejected', async () => {
    const t = await freshTenant('Andere');
    await expect(insertAsApp(t, t, 'emergency')).rejects.toMatchObject({ code: '23514' });
  });

  it('the check names exactly the roles order and fallback', async () => {
    const res = await migrator.query<{ def: string }>(
      `select pg_get_constraintdef(oid) as def from pg_constraint
        where conname = 'voice_agents_role_ck'`,
    );
    expect(res.rows).toHaveLength(1);
    const def = res.rows[0]?.def ?? '';
    expect(def).toContain(`'order'`);
    expect(def).toContain(`'fallback'`);
  });
});

describe('resolveVoiceAgent — restaurant and role of an agent', () => {
  let a: string;
  let b: string;
  let orderA: string;
  let fallbackA: string;
  let fallbackB: string;
  let revokedFallbackA: string;

  beforeAll(async () => {
    a = await freshTenant('Zuordnung A');
    b = await freshTenant('Zuordnung B');
    orderA = (await seedVoiceAgent(migrator, a)).providerAgentId;
    revokedFallbackA = (
      await seedVoiceAgent(migrator, a, { role: 'fallback', revokedAt: REVOKED_AT })
    ).providerAgentId;
    fallbackA = (await seedVoiceAgent(migrator, a, { role: 'fallback' })).providerAgentId;
    fallbackB = (await seedVoiceAgent(migrator, b, { role: 'fallback' })).providerAgentId;
  });

  it('names the role next to the restaurant', async () => {
    expect(await resolveVoiceAgent('retell', orderA)).toEqual({ tenant_id: a, role: 'order' });
    expect(await resolveVoiceAgent('retell', fallbackA)).toEqual({
      tenant_id: a,
      role: 'fallback',
    });
    expect(await resolveVoiceAgent('retell', fallbackB)).toEqual({
      tenant_id: b,
      role: 'fallback',
    });
  });

  it('a revoked fallback agent is unknown', async () => {
    expect(await resolveVoiceAgent('retell', revokedFallbackA)).toBeNull();
  });
});

describe('readLiveVoiceAgents — under the tenant, never across restaurants', () => {
  let a: string;
  let b: string;
  let empty: string;
  let orderA: string;
  let fallbackA: string;
  let orderB: string;
  let fallbackB: string;

  // Ein Agent mit Abgleich-Stand; ohne Version noch nie veroeffentlicht.
  // Der Entwurf traegt immer schon eine neuere Vorlage als die veroeffentlichte Fassung.
  const agentWith = async (
    tenantId: string,
    role: string,
    publishedVersion?: number,
    publishedTemplateVersion = 1,
  ) => {
    const agent = await seedVoiceAgent(migrator, tenantId, { role });
    await seedVoiceAgentSync(migrator, tenantId, agent.id, {
      draftVersion: 9,
      templateVersion: 99,
      ...(publishedVersion === undefined ? {} : { publishedVersion, publishedTemplateVersion }),
    });
    return agent.providerAgentId;
  };

  beforeAll(async () => {
    a = await freshTenant('Aktiv A');
    b = await freshTenant('Aktiv B');
    empty = await freshTenant('Ohne Agent');
    await seedVoiceAgent(migrator, a, { revokedAt: REVOKED_AT });
    orderA = await agentWith(a, 'order', 3, 12);
    fallbackA = await agentWith(a, 'fallback', 1, 2);
    orderB = await agentWith(b, 'order', 7, 13);
    fallbackB = await agentWith(b, 'fallback', 5, 1);
    await seedVoiceAgent(migrator, empty, { revokedAt: REVOKED_AT });
  });

  const read = (tenantId: string) =>
    withTenant(tenantId, (tx) => readLiveVoiceAgents(tx, 'retell'));

  it('gives each restaurant its own active agents with version and template as published, not the draft', async () => {
    expect(await read(a)).toEqual({
      order: { agent_id: orderA, published_version: 3, published_template_version: 12 },
      fallback: { agent_id: fallbackA, published_version: 1, published_template_version: 2 },
    });
    expect(await read(b)).toEqual({
      order: { agent_id: orderB, published_version: 7, published_template_version: 13 },
      fallback: { agent_id: fallbackB, published_version: 5, published_template_version: 1 },
    });
  });

  it('a restaurant without active agents gets none, never those of another restaurant', async () => {
    expect(await read(empty)).toEqual({ order: null, fallback: null });
  });

  it('version 0 is a published version, not a missing one', async () => {
    const t = await freshTenant('Version null');
    const order = await agentWith(t, 'order', 0);
    expect(await read(t)).toEqual({
      order: { agent_id: order, published_version: 0, published_template_version: 1 },
      fallback: null,
    });
  });

  it('an agent never published and one registered by hand without a sync state have no version', async () => {
    const t = await freshTenant('Unveroeffentlicht');
    const order = await agentWith(t, 'order');
    const fallback = await seedVoiceAgent(migrator, t, { role: 'fallback' });
    expect(await read(t)).toEqual({
      order: { agent_id: order, published_version: null, published_template_version: null },
      fallback: {
        agent_id: fallback.providerAgentId,
        published_version: null,
        published_template_version: null,
      },
    });
  });

  it('the version of a revoked agent never counts for its successor', async () => {
    const t = await freshTenant('Nachfolger');
    const old = await seedVoiceAgent(migrator, t, { revokedAt: REVOKED_AT });
    await seedVoiceAgentSync(migrator, t, old.id, { status: 'retired', publishedVersion: 4 });
    const order = await agentWith(t, 'order');
    expect(await read(t)).toMatchObject({ order: { agent_id: order, published_version: null } });
  });
});
