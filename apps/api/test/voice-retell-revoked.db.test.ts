import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  seedAlwaysOpen,
  seedTenant,
  seedVoiceAgent,
  voiceCallsOf,
  type DbClient,
} from '@fluvo/db/testing';
import { revokeVoiceAgent } from '@fluvo/module-voice';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { movableClock } from './helpers/clock.js';
import {
  RETELL_EVENTS_URL,
  RETELL_FUNCTIONS_URL,
  RETELL_KEYS,
  RETELL_SOURCE_IPS,
  fingerprint,
  postRetell,
  retellCall,
} from './helpers/retell.js';

// Der Eingang von Retell nach dem Widerruf eines Agenten, der eben noch Anrufe brachte: Er wird behandelt wie ein
// unbekannter. Ein Funktionsaufruf bekommt 200 mit der Uebergabe an einen Menschen, ein Ereignis 404, und in
// `voice_calls` entsteht nichts mehr. Erfundene Daten.

const T0 = new Date('2026-12-02T09:00:00.000Z');
const TS = T0.getTime();

let migrator: DbClient;
let tenantA: string;
let app: FastifyInstance;

function ask(agentId: string): Promise<LightMyRequestResponse> {
  return postRetell(app, RETELL_FUNCTIONS_URL, {
    raw: JSON.stringify({
      name: 'get_opening_state',
      args: {},
      call: retellCall(fakeProviderId('call_widerruf'), agentId),
    }),
    ts: TS,
  });
}

function started(callId: string, agentId: string): Promise<LightMyRequestResponse> {
  return postRetell(app, RETELL_EVENTS_URL, {
    raw: JSON.stringify({ event: 'call_started', call: retellCall(callId, agentId) }),
    ts: TS,
  });
}

async function callsFor(callId: string) {
  return (await voiceCallsOf(migrator, tenantA)).filter((row) => row.provider_call_id === callId);
}

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Widerruf Eingang (erfunden)' })).id;
  await seedAlwaysOpen(migrator, tenantA);
  app = buildApp({
    deps: movableClock(T0).deps,
    voice: { retellApiKeys: RETELL_KEYS, retellSourceIps: RETELL_SOURCE_IPS },
  });
});

afterAll(async () => {
  await app.close();
  await closeQuietly(migrator);
});

describe('the Retell inbound after an agent is revoked', () => {
  it('a function call that was answered before is handed to a human, like for an unknown agent', async () => {
    const agent = (await seedVoiceAgent(migrator, tenantA)).providerAgentId;
    const before = await ask(agent);
    expect(before.statusCode).toBe(200);
    expect(before.json()).not.toMatchObject({ next_step: 'hand_to_human' });

    expect(
      await withTenant(tenantA, (tx) =>
        revokeVoiceAgent(tx, { provider: 'retell', provider_agent_id: agent }, T0),
      ),
    ).toEqual({ ok: true, status: 'revoked' });

    const after = await ask(agent);
    const unknown = await ask(fakeProviderId('agent_unbekannt'));
    expect(after.statusCode).toBe(200);
    expect(after.json()).toMatchObject({ ok: false, next_step: 'hand_to_human' });
    expect(fingerprint(after)).toBe(fingerprint(unknown));
  });

  it('an event that was recorded before gets 404 and writes nothing', async () => {
    const agent = (await seedVoiceAgent(migrator, tenantA)).providerAgentId;
    const beforeCall = fakeProviderId('call_widerruf');
    expect((await started(beforeCall, agent)).statusCode).toBe(204);
    expect(await callsFor(beforeCall)).toHaveLength(1);

    expect(
      await withTenant(tenantA, (tx) =>
        revokeVoiceAgent(tx, { provider: 'retell', provider_agent_id: agent }, T0),
      ),
    ).toEqual({ ok: true, status: 'revoked' });

    const afterCall = fakeProviderId('call_widerruf');
    const after = await started(afterCall, agent);
    expect(after.statusCode).toBe(404);
    expect(after.json()).toEqual({ error: 'not_found' });
    expect(await callsFor(afterCall)).toEqual([]);
  });
});
