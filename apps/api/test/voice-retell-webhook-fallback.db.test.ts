import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  seedOpeningHours,
  seedTenant,
  seedVoiceAgent,
  type DbClient,
} from '@fluvo/db/testing';
import type { ErrorReport } from '@fluvo/schemas';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { VoiceInboundOptions } from '../src/routes/voice-retell-inbound.js';
import { movableClock } from './helpers/clock.js';
import {
  FAKE_PHONE,
  FAKE_PHONE_OTHER,
  RETELL_EVENTS_URL,
  RETELL_KEYS,
  RETELL_SOURCE_IPS,
  phoneSpellings,
  postRetell,
  retellCall,
} from './helpers/retell.js';

// Hebt der Notfall-Agent ab, ohne dass der Server ihn vor dem Abheben gewaehlt hat, hat unser Server nicht oder leer
// geantwortet (E20): Dann geht genau eine Meldung `server.voice_webhook_fallback` an den Meldeweg (ADR 0060), ohne
// Rufnummer. Hat der Server den Notfall-Agenten selbst gewaehlt (`accept_fallback`), oder hebt der Bestell-Agent ab,
// gibt es keine. Erfundene Daten.

const RETELL_CALL_INBOUND_URL = '/api/voice/retell/call-inbound';
const T0 = new Date('2026-12-01T10:00:00.000Z');
const TS = T0.getTime();
const END_MS = Date.parse('2026-12-01T10:00:00.000Z');
const DURATION_MS = END_MS - Date.parse('2026-12-01T09:58:00.000Z');

let migrator: DbClient;
let tenantId: string;
let orderAgent: string;
let fallbackAgent: string;
let deviceReachable = true;
let transferPhone: string | null = '+493023125077';

const inbound: VoiceInboundOptions = {
  isAiIntakeActive: async () => true,
  readTransferPhone: async () => transferPhone,
  isIntakeDeviceReachable: async () => deviceReachable,
  readCallDetails: async () => ({
    payment_text: 'Bezahlt wird bar beim Fahrer.',
    order_types_now: 'pickup,delivery',
  }),
};

// Eine `sleep`-Naht, die nur beim Abbruch der Frist aufloest, nie von selbst: So gewinnt die Frist der Fragen vor dem
// Abheben nie, und die Tests haengen nicht von der Laufzeit ab (testing.md).
function holdUntilAborted(_ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

function buildReportingApp(reports: ErrorReport[]): FastifyInstance {
  return buildApp({
    deps: movableClock(T0).deps,
    voice: {
      retellApiKeys: RETELL_KEYS,
      retellSourceIps: RETELL_SOURCE_IPS,
      inbound,
      sleep: holdUntilAborted,
    },
    errorReporter: () => ({ report: (report) => void reports.push(report) }),
  });
}

// Beide Agenten abonnieren beim Anbieter nur das Ende; also stellt der Server den Notfall am Ende fest. Ein Ende ohne
// vorheriges `call_started` und ohne Entscheidung legt die Zeile an.
function ended(app: FastifyInstance, callId: string, agentId: string) {
  return postRetell(app, RETELL_EVENTS_URL, {
    raw: JSON.stringify({
      event: 'call_ended',
      call: retellCall(callId, agentId, {
        end_timestamp: END_MS,
        duration_ms: DURATION_MS,
        disconnection_reason: 'user_hangup',
      }),
    }),
    ts: TS,
  });
}

function askInbound(
  app: FastifyInstance,
  callId: string,
  agentId: string,
): Promise<LightMyRequestResponse> {
  return postRetell(app, RETELL_CALL_INBOUND_URL, {
    raw: JSON.stringify({
      event: 'call_inbound',
      call_inbound: {
        call_id: callId,
        agent_id: agentId,
        from_number: FAKE_PHONE,
        to_number: FAKE_PHONE_OTHER,
      },
    }),
    ts: TS,
  });
}

function webhookFallbacks(reports: readonly ErrorReport[]): readonly ErrorReport[] {
  return reports.filter((report) => report.kind === 'server.voice_webhook_fallback');
}

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantId = (await seedTenant(migrator, { name: 'Test-Pizzeria Notfall-Meldung (erfunden)' })).id;
  for (let weekday = 0; weekday <= 6; weekday += 1) {
    await seedOpeningHours(migrator, tenantId, { weekday, openTime: '10:00', closeTime: '22:00' });
  }
  orderAgent = (await seedVoiceAgent(migrator, tenantId)).providerAgentId;
  fallbackAgent = (await seedVoiceAgent(migrator, tenantId, { role: 'fallback' })).providerAgentId;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('call_ended of the fallback agent without a decision for it', () => {
  it('reports server.voice_webhook_fallback exactly once, without a number', async () => {
    const reports: ErrorReport[] = [];
    const app = buildReportingApp(reports);
    const callId = fakeProviderId('call_fb_unasked');
    try {
      expect((await ended(app, callId, fallbackAgent)).statusCode).toBe(204);
      expect((await ended(app, callId, fallbackAgent)).statusCode).toBe(204);
    } finally {
      await app.close();
    }
    expect(webhookFallbacks(reports)).toEqual([
      expect.objectContaining({
        kind: 'server.voice_webhook_fallback',
        route: RETELL_EVENTS_URL,
        tenant_id: tenantId,
      }),
    ]);
    const text = JSON.stringify(reports);
    for (const spelling of phoneSpellings(FAKE_PHONE)) expect(text).not.toContain(spelling);
    expect(text).not.toContain(callId);
  });

  it('reports also when the server answered empty before', async () => {
    const reports: ErrorReport[] = [];
    const app = buildReportingApp(reports);
    const callId = fakeProviderId('call_fb_empty');
    transferPhone = null;
    try {
      const answer = await askInbound(app, callId, fallbackAgent);
      expect(answer.rawPayload.toString('utf8')).toBe('{"call_inbound":{}}');
      expect((await ended(app, callId, fallbackAgent)).statusCode).toBe(204);
    } finally {
      transferPhone = '+493023125077';
      await app.close();
    }
    expect(webhookFallbacks(reports)).toHaveLength(1);
  });
});

describe('call_ended without a report', () => {
  it('the fallback agent that the server chose itself', async () => {
    const reports: ErrorReport[] = [];
    const app = buildReportingApp(reports);
    const callId = fakeProviderId('call_fb_chosen');
    deviceReachable = false;
    try {
      const answer = await askInbound(app, callId, fallbackAgent);
      expect(JSON.parse(answer.rawPayload.toString('utf8'))).toEqual({
        call_inbound: { override_agent_id: fallbackAgent },
      });
      expect((await ended(app, callId, fallbackAgent)).statusCode).toBe(204);
    } finally {
      deviceReachable = true;
      await app.close();
    }
    expect(webhookFallbacks(reports)).toEqual([]);
  });

  it('the order agent', async () => {
    const reports: ErrorReport[] = [];
    const app = buildReportingApp(reports);
    const callId = fakeProviderId('call_fb_order');
    try {
      const answer = await askInbound(app, callId, fallbackAgent);
      expect(JSON.parse(answer.rawPayload.toString('utf8'))).toMatchObject({
        call_inbound: { override_agent_id: orderAgent },
      });
      expect((await ended(app, callId, orderAgent)).statusCode).toBe(204);
    } finally {
      await app.close();
    }
    expect(webhookFallbacks(reports)).toEqual([]);
  });
});
