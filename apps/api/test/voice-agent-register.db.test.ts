import { resolveVoiceAgent } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  seedTenant,
  seedVoiceAgent,
  type DbClient,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerVoiceAgentForTenant } from '../ops/register-voice-agent-write.js';

// Schreibweg von `pnpm voice:register-agent` gegen echtes PostgreSQL als `fluvo_app` unter dem Tenant: Danach findet
// die Zuordnung den Anruf beim richtigen Restaurant. Eine unbekannte Tenant-ID legt nichts an; eine vergebene
// Agent-ID, auch eines anderen Restaurants oder widerrufen, ergibt `agent_taken`. Erfundene IDs.

let migrator: DbClient;
let tenantA: string;
let tenantB: string;

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Agent A (erfunden)' })).id;
  tenantB = (await seedTenant(migrator, { name: 'Test-Pizzeria Agent B (erfunden)' })).id;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

// Je Restaurant und Rolle ist hoechstens ein Agent aktiv (Migration 0053): Jeder Test, der einen aktiven Agenten
// eintraegt, bekommt ein eigenes Restaurant.
async function freshTenant(label: string): Promise<string> {
  return (await seedTenant(migrator, { name: `Test-Pizzeria Agent ${label} (erfunden)` })).id;
}

describe('registerVoiceAgentForTenant', () => {
  it('registers the agent for exactly this restaurant', async () => {
    const owner = await freshTenant('Eintragen');
    const agentId = fakeProviderId('agent_reg');
    const result = await registerVoiceAgentForTenant(owner, agentId);
    expect(result).toEqual({ ok: true, voice_agent_id: expect.any(String) });
    expect(await resolveVoiceAgent('retell', agentId)).toEqual({ tenant_id: owner, role: 'order' });
  });

  it('creates nothing for an unknown tenant id', async () => {
    const agentId = fakeProviderId('agent_reg');
    expect(await registerVoiceAgentForTenant(randomUUID(), agentId)).toEqual({
      ok: false,
      error: 'tenant_not_found',
    });
    expect(await resolveVoiceAgent('retell', agentId)).toBeNull();
  });

  it('an agent id of another restaurant is taken and stays with it', async () => {
    const owner = await freshTenant('Vergeben');
    const agentId = (await seedVoiceAgent(migrator, owner)).providerAgentId;
    expect(await registerVoiceAgentForTenant(tenantB, agentId)).toEqual({
      ok: false,
      error: 'agent_taken',
    });
    expect(await resolveVoiceAgent('retell', agentId)).toEqual({ tenant_id: owner, role: 'order' });
  });

  it('the same agent twice for the same restaurant is taken as well', async () => {
    const owner = await freshTenant('Doppelt');
    const agentId = fakeProviderId('agent_reg');
    await registerVoiceAgentForTenant(owner, agentId);
    expect(await registerVoiceAgentForTenant(owner, agentId)).toEqual({
      ok: false,
      error: 'agent_taken',
    });
  });

  it('a restaurant with an active agent gets agent_exists for another one, and the first stays', async () => {
    const owner = await freshTenant('Schon aktiv');
    const first = fakeProviderId('agent_reg');
    const second = fakeProviderId('agent_reg');
    await registerVoiceAgentForTenant(owner, first);
    expect(await registerVoiceAgentForTenant(owner, second)).toEqual({
      ok: false,
      error: 'agent_exists',
    });
    expect(await resolveVoiceAgent('retell', first)).toEqual({ tenant_id: owner, role: 'order' });
    expect(await resolveVoiceAgent('retell', second)).toBeNull();
  });

  it('a revoked agent id stays taken and is not revived', async () => {
    const agentId = (
      await seedVoiceAgent(migrator, tenantA, { revokedAt: new Date('2026-11-20T08:00:00.000Z') })
    ).providerAgentId;
    expect(await registerVoiceAgentForTenant(tenantB, agentId)).toEqual({
      ok: false,
      error: 'agent_taken',
    });
    expect(await resolveVoiceAgent('retell', agentId)).toBeNull();
  });
});

describe('registerVoiceAgentForTenant with an id that no provider could issue', () => {
  it('answers with a typed result instead of failing on the check of the table', async () => {
    for (const agentId of ['', 'agent mit leerzeichen', 'agent%', 'a'.repeat(129)]) {
      expect(await registerVoiceAgentForTenant(tenantA, agentId)).toEqual({
        ok: false,
        error: 'invalid_agent_id',
      });
    }
  });
});
