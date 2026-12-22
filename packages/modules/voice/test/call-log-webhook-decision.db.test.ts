import {
  readWebhookDecision,
  recordCallEndedDiscardingQuotes,
  recordCallStarted,
  recordWebhookDecision,
} from '@fluvo/module-voice';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  seedTenant,
  voiceCallDecisionOf,
  voiceCallsOf,
  type DbClient,
} from '@fluvo/db/testing';
import type { VoiceWebhookDecision } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Die Entscheidung vor dem Abheben je Anruf festhalten (K28), als `fluvo_app` unter RLS, ohne Rufnummer. Nur die erste
// zaehlt: Ein wiederholter Webhook bekommt sie zurueck. Beginn und Ende des Anrufs kommen danach und vertragen die
// schon angelegte Zeile. Eine Anruf-ID eines anderen Restaurants aendert nichts. Erfundene IDs.

const STARTED = new Date('2026-12-01T10:00:05.000Z');
const ENDED = new Date('2026-12-01T10:04:05.000Z');

let migrator: DbClient;
let a: string;
let b: string;

function decision(callId: string, value: VoiceWebhookDecision) {
  return { provider: 'retell' as const, provider_call_id: callId, decision: value };
}

async function rowsFor(tenantId: string, callId: string) {
  return (await voiceCallsOf(migrator, tenantId)).filter((row) => row.provider_call_id === callId);
}

beforeAll(async () => {
  migrator = await connectMigrator();
  a = (await seedTenant(migrator, { name: 'Test-Pizzeria Webhook A (erfunden)' })).id;
  b = (await seedTenant(migrator, { name: 'Test-Pizzeria Webhook B (erfunden)' })).id;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('recordWebhookDecision', () => {
  it('records the decision of a new call, without start or end', async () => {
    const callId = fakeProviderId('call_hook');
    expect(await recordWebhookDecision(a, decision(callId, 'accept_order'))).toEqual({
      ok: true,
      status: 'recorded',
      decision: 'accept_order',
    });
    expect(await voiceCallDecisionOf(migrator, a, callId)).toBe('accept_order');
    expect(await rowsFor(a, callId)).toEqual([
      expect.objectContaining({ started_at: null, ended_at: null, outcome: null }),
    ]);
  });

  it('a second decision for the same call keeps the first and returns it', async () => {
    const callId = fakeProviderId('call_hook');
    await recordWebhookDecision(a, decision(callId, 'accept_order'));
    expect(await recordWebhookDecision(a, decision(callId, 'accept_fallback'))).toEqual({
      ok: true,
      status: 'duplicate',
      decision: 'accept_order',
    });
    expect(await voiceCallDecisionOf(migrator, a, callId)).toBe('accept_order');
    expect(await rowsFor(a, callId)).toHaveLength(1);
  });

  it('a call id of another restaurant is foreign and stays unchanged', async () => {
    const callId = fakeProviderId('call_hook');
    await recordWebhookDecision(a, decision(callId, 'reject'));
    expect(await recordWebhookDecision(b, decision(callId, 'accept_order'))).toEqual({
      ok: false,
      error: 'foreign_call',
    });
    expect(await voiceCallDecisionOf(migrator, a, callId)).toBe('reject');
    expect(await voiceCallDecisionOf(migrator, b, callId)).toBeUndefined();
  });
});

describe('readWebhookDecision', () => {
  it('reads back the decision of its own restaurant, and null for an unknown call', async () => {
    const callId = fakeProviderId('call_hook');
    await recordWebhookDecision(a, decision(callId, 'accept_fallback'));
    expect(await readWebhookDecision(a, 'retell', callId)).toBe('accept_fallback');
    expect(await readWebhookDecision(a, 'retell', fakeProviderId('call_hook'))).toBeNull();
  });

  it('never reads the decision of another restaurant', async () => {
    const callId = fakeProviderId('call_hook');
    await recordWebhookDecision(a, decision(callId, 'accept_order'));
    // B teilt den globalen Eindeutigkeits-Index der Anruf-ID, sieht die Zeile von A unter RLS aber nicht.
    expect(await readWebhookDecision(b, 'retell', callId)).toBeNull();
    expect(await readWebhookDecision(a, 'retell', callId)).toBe('accept_order');
  });
});

describe('start and end after the decision', () => {
  it('call_started fills in the start of the row the decision created, and keeps the decision', async () => {
    const callId = fakeProviderId('call_hook');
    await recordWebhookDecision(a, decision(callId, 'accept_fallback'));
    expect(
      await recordCallStarted(a, {
        kind: 'call_started',
        provider: 'retell',
        provider_call_id: callId,
        provider_agent_id: 'agent_unecht_notfall',
        started_at: STARTED,
      }),
    ).toEqual({ ok: true, status: 'recorded' });
    expect(await rowsFor(a, callId)).toEqual([
      expect.objectContaining({ started_at: STARTED, ended_at: null }),
    ]);
    expect(await voiceCallDecisionOf(migrator, a, callId)).toBe('accept_fallback');
  });

  it('call_ended keeps the decision', async () => {
    const callId = fakeProviderId('call_hook');
    await recordWebhookDecision(a, decision(callId, 'accept_order'));
    const end = await recordCallEndedDiscardingQuotes(a, {
      kind: 'call_ended',
      provider: 'retell',
      provider_call_id: callId,
      provider_agent_id: 'agent_unecht_bestellung',
      started_at: STARTED,
      ended_at: ENDED,
      duration_seconds: 240,
      end_reason: { kind: 'normal', code: 'caller_hangup' },
    });
    expect(end).toMatchObject({ ok: true, status: 'recorded' });
    expect(await rowsFor(a, callId)).toEqual([
      expect.objectContaining({ started_at: STARTED, ended_at: ENDED, outcome: 'no_order' }),
    ]);
    expect(await voiceCallDecisionOf(migrator, a, callId)).toBe('accept_order');
  });
});
