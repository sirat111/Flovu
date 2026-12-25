import { tenantCheckPort } from '@fluvo/module-voice';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  runAsTenant,
  seedTenant,
  seedVoiceAgent,
  type DbClient,
} from '@fluvo/db/testing';
import type { ErrorReport } from '@fluvo/schemas';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import type { VoiceOptions } from '../src/routes/voice-retell.js';
import { movableClock } from './helpers/clock.js';
import { manualDeadline } from './helpers/manual-deadline.js';
import {
  RETELL_FUNCTIONS_URL,
  RETELL_KEYS,
  RETELL_SOURCE_IPS,
  collectingLog,
  logEntries,
  postRetell,
  retellCall,
} from './helpers/retell.js';

// `escalate_to_human` ueber die Route (ADR 0074): Der Zettel entsteht im Restaurant des Agenten. Wo unklar ist, ob er
// entstand — Frist um, Anruf gesperrt, Fehler, Agent unbekannt, Drossel —, antwortet der Server 503, damit Retell
// wiederholt; eine Antwort mit 200 hiesse dort „Zettel da“. Der Fall hat eine eigene Meldeart, getrennt von der
// verlorenen Bestellung. Weder Log noch Meldung tragen Rufnummer, Name, Adresse oder den Grund der Uebergabe. Selbst
// signierte Aufrufe, erfundene Daten.

const T0 = new Date('2026-12-01T10:00:00.000Z');
const CALLER = '+493023125771';
const UNAVAILABLE = 'server.voice_ticket_unavailable';
const ARGS = {
  reason: 'allergy',
  quote_id: '',
  draft: {
    contact_name: 'Testkundin Uebergabe',
    delivery_address: { street: 'Uebergabeweg (erfunden)' },
  },
};

let migrator: DbClient;
let tenantA: string;
let tenantB: string;
let agentA: string;
let agentB: string;

interface TestApp {
  readonly app: FastifyInstance;
  readonly reports: ErrorReport[];
  readonly lines: string[];
}

function testApp(
  voice: Partial<VoiceOptions> = {},
  overrides: Partial<BuildAppOptions> = {},
): TestApp {
  const reports: ErrorReport[] = [];
  const lines: string[] = [];
  const app = buildApp({
    deps: movableClock(T0).deps,
    log: collectingLog(lines),
    errorReporter: () => ({ report: (report) => void reports.push(report) }),
    voice: { retellApiKeys: RETELL_KEYS, retellSourceIps: RETELL_SOURCE_IPS, ...voice },
    ...overrides,
  });
  return { app, reports, lines };
}

function escalate(
  app: FastifyInstance,
  callId: string,
  agent: string = agentA,
): Promise<LightMyRequestResponse> {
  const raw = JSON.stringify({
    name: 'escalate_to_human',
    args: ARGS,
    call: retellCall(callId, agent, {
      from_number: CALLER,
      retell_llm_dynamic_variables: undefined,
    }),
  });
  return postRetell(app, RETELL_FUNCTIONS_URL, { raw, ts: T0.getTime() });
}

async function ticketCount(tenantId: string): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ n: number }>(
      `select count(*)::int as n from callback_tickets`,
    );
    return res.rows[0]?.n ?? -1;
  });
}

function expectUnavailable(res: LightMyRequestResponse): void {
  expect(res.statusCode).toBe(503);
  expect(res.json()).toEqual({ error: 'unavailable' });
}

function expectNoPersonalData(...texts: readonly unknown[]): void {
  const all = JSON.stringify(texts);
  for (const value of ['23125771', 'Testkundin', 'Uebergabeweg', 'allergy']) {
    expect(all).not.toContain(value);
  }
}

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Uebergabe A (erfunden)' })).id;
  tenantB = (await seedTenant(migrator, { name: 'Test-Pizzeria Uebergabe B (erfunden)' })).id;
  agentA = (await seedVoiceAgent(migrator, tenantA)).providerAgentId;
  agentB = (await seedVoiceAgent(migrator, tenantB)).providerAgentId;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('POST /api/voice/retell/functions — escalate_to_human', () => {
  it('opens the ticket in the restaurant of the agent only, once per call', async () => {
    const { app, reports, lines } = testApp();
    const before = await ticketCount(tenantA);
    try {
      const callId = fakeProviderId('call_escalate');
      for (let round = 0; round < 2; round += 1) {
        const res = await escalate(app, callId);
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({
          ok: true,
          tool: 'escalate_to_human',
          result: { outcome: 'ticket_opened', next_step: 'proceed', has_callback_number: 'ja' },
          say: '',
        });
      }
    } finally {
      await app.close();
    }
    expect(await ticketCount(tenantA)).toBe(before + 1);
    expect(await ticketCount(tenantB)).toBe(0);
    expect(reports).toEqual([]);
    expectNoPersonalData(lines, reports);
  });

  it('the call of another restaurant: handed over, no ticket there and no change here', async () => {
    const { app, reports } = testApp();
    const before = await ticketCount(tenantA);
    try {
      const callId = fakeProviderId('call_escalate_foreign');
      expect((await escalate(app, callId)).statusCode).toBe(200);
      const foreign = await escalate(app, callId, agentB);
      expect(foreign.statusCode).toBe(200);
      expect(foreign.json()).toMatchObject({ ok: false, error: 'check_failed' });
    } finally {
      await app.close();
    }
    expect(await ticketCount(tenantA)).toBe(before + 1);
    expect(await ticketCount(tenantB)).toBe(0);
    expect(reports).toEqual([
      expect.objectContaining({ kind: 'server.voice_check_failed', error_type: 'foreign_call' }),
    ]);
    expectNoPersonalData(reports);
  });

  it('an unexpected failure: 503, reported without its text, and the retry opens the ticket', async () => {
    const failing = testApp({
      checkPortFor: (tenant) => ({
        ...tenantCheckPort(tenant),
        openCallbackTicket: async () => {
          throw Object.assign(new TypeError(`kaputt bei ${CALLER}`), { code: '57014' });
        },
      }),
      elapsedMs: () => 0,
    });
    const working = testApp();
    const before = await ticketCount(tenantA);
    try {
      const callId = fakeProviderId('call_escalate_failed');
      expectUnavailable(await escalate(failing.app, callId));
      expect(await ticketCount(tenantA)).toBe(before);
      expect((await escalate(working.app, callId)).statusCode).toBe(200);
      expect(await ticketCount(tenantA)).toBe(before + 1);
    } finally {
      await failing.app.close();
      await working.app.close();
    }
    expect(failing.reports).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'server.voice_check_failed',
          error_type: 'TypeError',
          error_code: '57014',
        }),
        expect.objectContaining({ kind: UNAVAILABLE, error_type: 'failed', tenant_id: tenantA }),
      ]),
    );
    expect(logEntries(failing.lines)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ event: 'voice.ticket_unavailable', reason: 'failed' }),
      ]),
    );
    expect(failing.reports.map((report) => report.kind)).not.toContain(
      'server.voice_order_unavailable',
    );
    expectNoPersonalData(failing.lines, failing.reports);
  });

  it('a locked call, an unknown agent and a passed deadline: 503 with their reason', async () => {
    const busy = testApp({
      checkPortFor: (tenant) => ({
        ...tenantCheckPort(tenant),
        openCallbackTicket: async () => ({ unavailable: 'conversation_busy' }),
      }),
    });
    const deadline = manualDeadline();
    const slow = testApp({
      sleep: deadline.sleep,
      checkPortFor: (tenant) => ({
        ...tenantCheckPort(tenant),
        openCallbackTicket: () => {
          deadline.expire();
          return new Promise(() => undefined);
        },
      }),
    });
    const before = await ticketCount(tenantA);
    try {
      expectUnavailable(await escalate(busy.app, fakeProviderId('call_escalate_busy')));
      expectUnavailable(
        await escalate(
          busy.app,
          fakeProviderId('call_escalate_unknown'),
          fakeProviderId('agent_unbekannt'),
        ),
      );
      expectUnavailable(await escalate(slow.app, fakeProviderId('call_escalate_slow')));
    } finally {
      await busy.app.close();
      await slow.app.close();
    }
    expect(await ticketCount(tenantA)).toBe(before);
    const reasons = [...busy.reports, ...slow.reports]
      .filter((report) => report.kind === UNAVAILABLE)
      .map((report) => report.error_type);
    expect(reasons).toEqual(['call_busy', 'unknown_agent', 'deadline']);
    expectNoPersonalData(busy.lines, slow.lines, busy.reports, slow.reports);
  });

  it('a throttled call: 503 instead of an answer that looks like a ticket', async () => {
    const { app, reports } = testApp(
      {},
      {
        voiceTenantThrottle: {
          limit: 1,
          tenantLimit: 100,
          windowMs: 60_000,
          maxKeys: 100,
          globalLimit: 1_000,
        },
      },
    );
    try {
      const callId = fakeProviderId('call_escalate_throttled');
      expect((await escalate(app, callId)).statusCode).toBe(200);
      expectUnavailable(await escalate(app, callId));
    } finally {
      await app.close();
    }
    expect(reports).toEqual([
      expect.objectContaining({ kind: UNAVAILABLE, error_type: 'throttled' }),
    ]);
  });
});
