import { resolveVoiceAgent, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  runAsTenant,
  seedTenant,
  seedVoiceAgent,
  type DbClient,
} from '@fluvo/db/testing';
import { revokeVoiceAgent } from '@fluvo/module-voice';
import type { RevokeVoiceAgentResult } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Widerruf eines Agenten (Migration 0050) als `fluvo_app` unter dem Tenant des Restaurants: Danach findet die
// Zuordnung ihn nicht mehr. Endgueltig, der erste Zeitpunkt bleibt. Ein Agent eines anderen Restaurants ergibt
// `not_found` wie ein unbekannter — ohne Auskunft und ohne Aenderung an dessen Zeile. Erfundene IDs.

const NOW = new Date('2026-12-02T09:00:00.000Z');
const LATER = new Date('2026-12-02T11:30:00.000Z');
const EARLIER_REVOCATION = new Date('2026-11-20T08:00:00.000Z');

let migrator: DbClient;
let a: string;
let b: string;

function revokeAs(
  tenantId: string,
  providerAgentId: string,
  now: Date = NOW,
): Promise<RevokeVoiceAgentResult> {
  return withTenant(tenantId, (tx) =>
    revokeVoiceAgent(tx, { provider: 'retell', provider_agent_id: providerAgentId }, now),
  );
}

// Die Zeile, gelesen als Eigentuemer unter dem Tenant, dem sie gehoert.
async function revokedAtOf(tenantId: string, providerAgentId: string): Promise<Date | null> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ revoked_at: Date | null }>(
      'select revoked_at from voice_agents where provider_agent_id = $1',
      [providerAgentId],
    );
    const row = res.rows[0];
    if (row === undefined) throw new Error('voice agent row missing');
    return row.revoked_at;
  });
}

beforeAll(async () => {
  migrator = await connectMigrator();
  a = (await seedTenant(migrator, { name: 'Test-Pizzeria Widerruf A (erfunden)' })).id;
  b = (await seedTenant(migrator, { name: 'Test-Pizzeria Widerruf B (erfunden)' })).id;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('revokeVoiceAgent', () => {
  it('revokes an active agent of this restaurant at the time passed in', async () => {
    const agent = (await seedVoiceAgent(migrator, a)).providerAgentId;
    expect(await resolveVoiceAgent('retell', agent)).toEqual({ tenant_id: a });

    expect(await revokeAs(a, agent)).toEqual({ ok: true, status: 'revoked' });
    expect(await revokedAtOf(a, agent)).toEqual(NOW);
    expect(await resolveVoiceAgent('retell', agent)).toBeNull();
  });

  it('a second revocation changes nothing and keeps the first time', async () => {
    const agent = (await seedVoiceAgent(migrator, a)).providerAgentId;
    await revokeAs(a, agent, NOW);

    expect(await revokeAs(a, agent, LATER)).toEqual({ ok: true, status: 'already_revoked' });
    expect(await revokedAtOf(a, agent)).toEqual(NOW);
  });

  it('an agent revoked earlier stays revoked at its own time', async () => {
    const agent = (await seedVoiceAgent(migrator, a, { revokedAt: EARLIER_REVOCATION }))
      .providerAgentId;

    expect(await revokeAs(a, agent)).toEqual({ ok: true, status: 'already_revoked' });
    expect(await revokedAtOf(a, agent)).toEqual(EARLIER_REVOCATION);
  });

  it('an agent id nobody holds is not found', async () => {
    expect(await revokeAs(a, fakeProviderId('agent_unbekannt'))).toEqual({
      ok: false,
      error: 'not_found',
    });
  });

  it('an id that no provider could issue is rejected before the database is asked', async () => {
    for (const agent of ['', 'agent mit leerzeichen', 'agent%', 'a'.repeat(129)]) {
      expect(await revokeAs(a, agent)).toEqual({ ok: false, error: 'invalid_agent_id' });
    }
  });
});

describe('revokeVoiceAgent across two restaurants', () => {
  it('B cannot revoke the agent of A: not found, and the row of A stays as it was', async () => {
    const agent = (await seedVoiceAgent(migrator, a)).providerAgentId;

    expect(await revokeAs(b, agent)).toEqual({ ok: false, error: 'not_found' });
    expect(await revokedAtOf(a, agent)).toBeNull();
    expect(await resolveVoiceAgent('retell', agent)).toEqual({ tenant_id: a });
  });

  it('B learns nothing about a revoked agent of A either: the same not found', async () => {
    const agent = (await seedVoiceAgent(migrator, a, { revokedAt: EARLIER_REVOCATION }))
      .providerAgentId;
    const unknown = await revokeAs(b, fakeProviderId('agent_unbekannt'));

    expect(await revokeAs(b, agent)).toEqual(unknown);
    expect(unknown).toEqual({ ok: false, error: 'not_found' });
    expect(await revokedAtOf(a, agent)).toEqual(EARLIER_REVOCATION);
  });

  it('A revoking its own agent leaves the agent of B active', async () => {
    const agentA = (await seedVoiceAgent(migrator, a)).providerAgentId;
    const agentB = (await seedVoiceAgent(migrator, b)).providerAgentId;

    expect(await revokeAs(a, agentA)).toEqual({ ok: true, status: 'revoked' });
    expect(await revokedAtOf(b, agentB)).toBeNull();
    expect(await resolveVoiceAgent('retell', agentB)).toEqual({ tenant_id: b });
  });
});
