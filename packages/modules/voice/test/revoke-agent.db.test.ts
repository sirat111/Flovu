import { resolveVoiceAgent, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  runAsTenant,
  seedTenant,
  seedVoiceAgent,
  seedVoiceAgentSync,
  voiceAgentSyncOf,
  type DbClient,
} from '@fluvo/db/testing';
import { publishVoiceAgent, revokeVoiceAgent, syncVoiceAgent } from '@fluvo/module-voice';
import { createFakeAgentAdmin } from '@fluvo/module-voice/testing';
import type { RevokeVoiceAgentResult } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { syncDeps } from './helpers/sync-db.js';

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
    expect(await resolveVoiceAgent('retell', agent)).toEqual({ tenant_id: a, role: 'order' });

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

// Je Restaurant und Rolle ist hoechstens ein Agent aktiv (Migration 0053): Ein Test, der einen aktiven Agenten liegen
// laesst, bekommt ein eigenes Restaurant.
async function freshTenant(label: string): Promise<string> {
  return (await seedTenant(migrator, { name: `Test-Pizzeria Widerruf ${label} (erfunden)` })).id;
}

describe('revokeVoiceAgent across two restaurants', () => {
  it('B cannot revoke the agent of A: not found, and the row of A stays as it was', async () => {
    const owner = await freshTenant('Fremd');
    const agent = (await seedVoiceAgent(migrator, owner)).providerAgentId;

    expect(await revokeAs(b, agent)).toEqual({ ok: false, error: 'not_found' });
    expect(await revokedAtOf(owner, agent)).toBeNull();
    expect(await resolveVoiceAgent('retell', agent)).toEqual({ tenant_id: owner, role: 'order' });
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
    const ownerA = await freshTenant('Eigener A');
    const ownerB = await freshTenant('Eigener B');
    const agentA = (await seedVoiceAgent(migrator, ownerA)).providerAgentId;
    const agentB = (await seedVoiceAgent(migrator, ownerB)).providerAgentId;

    expect(await revokeAs(ownerA, agentA)).toEqual({ ok: true, status: 'revoked' });
    expect(await revokedAtOf(ownerB, agentB)).toBeNull();
    expect(await resolveVoiceAgent('retell', agentB)).toEqual({ tenant_id: ownerB, role: 'order' });
  });
});

describe('revokeVoiceAgent and the sync state', () => {
  async function managed(label: string) {
    const t = await freshTenant(label);
    const agent = await seedVoiceAgent(migrator, t);
    await seedVoiceAgentSync(migrator, t, agent.id, { status: 'synced' });
    return { t, agent: agent.providerAgentId };
  }

  it('retires the sync state in the same transaction as the revocation', async () => {
    const x = await managed('Ruhestand');

    // Bricht die Transaktion nach dem Widerruf ab, bleiben Agent und Stand, wie sie waren.
    await expect(
      withTenant(x.t, async (tx) => {
        await revokeVoiceAgent(tx, { provider: 'retell', provider_agent_id: x.agent }, NOW);
        throw new Error('abgebrochen');
      }),
    ).rejects.toThrow('abgebrochen');
    expect(await revokedAtOf(x.t, x.agent)).toBeNull();
    expect(await syncStatusOf(x.t)).toBe('synced');

    expect(await revokeAs(x.t, x.agent)).toEqual({ ok: true, status: 'revoked' });
    expect(await syncStatusOf(x.t)).toBe('retired');
  });

  it('B revoking the agent of A leaves the sync state of A and of B alone', async () => {
    const x = await managed('Stand A');
    const y = await managed('Stand B');
    expect(await revokeAs(y.t, x.agent)).toEqual({ ok: false, error: 'not_found' });
    expect(await syncStatusOf(x.t)).toBe('synced');
    expect(await syncStatusOf(y.t)).toBe('synced');
  });

  it('A revoking its own agent retires only its own sync state', async () => {
    const x = await managed('Nur A');
    const y = await managed('Nicht B');
    expect(await revokeAs(x.t, x.agent)).toEqual({ ok: true, status: 'revoked' });
    expect(await syncStatusOf(x.t)).toBe('retired');
    expect(await syncStatusOf(y.t)).toBe('synced');
  });

  it('after the revocation the sync rests: no agent, no call to the provider', async () => {
    const x = await managed('Ruht');
    await revokeAs(x.t, x.agent);
    const admin = createFakeAgentAdmin();
    const deps = syncDeps(admin, () => NOW);
    expect(await syncVoiceAgent(deps, x.t, { trigger: 'command' })).toEqual({
      ok: false,
      error: 'no_agent',
    });
    expect(await publishVoiceAgent(deps, x.t)).toEqual({ ok: false, error: 'no_agent' });
    expect(admin.calls).toEqual([]);
    expect(await syncStatusOf(x.t)).toBe('retired');
  });
});

async function syncStatusOf(tenantId: string): Promise<unknown> {
  return (await voiceAgentSyncOf(migrator, tenantId))?.['status'];
}
