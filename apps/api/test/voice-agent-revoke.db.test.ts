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
import { revokeVoiceAgentForTenant } from '../ops/revoke-voice-agent-write.js';

// Schreibweg von `pnpm voice:revoke-agent` gegen echtes PostgreSQL als `fluvo_app` unter dem Tenant: Danach findet
// die Zuordnung den Agenten nicht mehr. Eine unbekannte Tenant-ID aendert nichts; der Agent eines anderen
// Restaurants ergibt `not_found` und bleibt dort aktiv. Erfundene IDs.

const NOW = new Date('2026-12-02T09:00:00.000Z');
const LATER = new Date('2026-12-02T11:30:00.000Z');

let migrator: DbClient;
let tenantA: string;
let tenantB: string;

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Widerruf Befehl A (erfunden)' })).id;
  tenantB = (await seedTenant(migrator, { name: 'Test-Pizzeria Widerruf Befehl B (erfunden)' })).id;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

// Je Restaurant und Rolle ist hoechstens ein Agent aktiv (Migration 0053); ein Test, der einen aktiven Agenten liegen
// laesst, bekommt deshalb ein eigenes Restaurant.
async function freshTenant(label: string): Promise<string> {
  return (await seedTenant(migrator, { name: `Test-Pizzeria Widerruf ${label} (erfunden)` })).id;
}

describe('revokeVoiceAgentForTenant', () => {
  it('revokes the agent of exactly this restaurant', async () => {
    const agentId = (await seedVoiceAgent(migrator, tenantA)).providerAgentId;
    expect(await revokeVoiceAgentForTenant(tenantA, agentId, NOW)).toEqual({
      ok: true,
      status: 'revoked',
    });
    expect(await resolveVoiceAgent('retell', agentId)).toBeNull();
  });

  it('a second run says already revoked', async () => {
    const agentId = (await seedVoiceAgent(migrator, tenantA)).providerAgentId;
    await revokeVoiceAgentForTenant(tenantA, agentId, NOW);
    expect(await revokeVoiceAgentForTenant(tenantA, agentId, LATER)).toEqual({
      ok: true,
      status: 'already_revoked',
    });
  });

  it('changes nothing for an unknown tenant id', async () => {
    const owner = await freshTenant('Unbekannt');
    const agentId = (await seedVoiceAgent(migrator, owner)).providerAgentId;
    expect(await revokeVoiceAgentForTenant(randomUUID(), agentId, NOW)).toEqual({
      ok: false,
      error: 'tenant_not_found',
    });
    expect(await resolveVoiceAgent('retell', agentId)).toEqual({ tenant_id: owner, role: 'order' });
  });

  it('the agent of another restaurant is not found and stays active there', async () => {
    const owner = await freshTenant('Besitzer');
    const agentId = (await seedVoiceAgent(migrator, owner)).providerAgentId;
    expect(await revokeVoiceAgentForTenant(tenantB, agentId, NOW)).toEqual({
      ok: false,
      error: 'not_found',
    });
    expect(await resolveVoiceAgent('retell', agentId)).toEqual({ tenant_id: owner, role: 'order' });
  });

  it('an agent id nobody holds is not found', async () => {
    expect(
      await revokeVoiceAgentForTenant(tenantA, fakeProviderId('agent_unbekannt'), NOW),
    ).toEqual({ ok: false, error: 'not_found' });
  });
});
