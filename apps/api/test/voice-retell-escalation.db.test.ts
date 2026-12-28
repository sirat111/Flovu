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
import {
  DEFAULT_VOICE_ESCALATION_THROTTLE,
  type VoiceOptions,
} from '../src/routes/voice-retell.js';
import type { KeyedThrottleConfig } from '../src/throttle.js';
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
const LOST = 'server.voice_ticket_lost';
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

// Eine Pruefung desselben Gespraechs, die nichts schreibt.
function checkOpening(app: FastifyInstance, callId: string): Promise<LightMyRequestResponse> {
  const raw = JSON.stringify({
    name: 'get_opening_state',
    args: {},
    call: retellCall(callId, agentA, {
      from_number: CALLER,
      retell_llm_dynamic_variables: undefined,
    }),
  });
  return postRetell(app, RETELL_FUNCTIONS_URL, { raw, ts: T0.getTime() });
}

const throttleWith = (limit: number): KeyedThrottleConfig => ({
  limit,
  tenantLimit: 100,
  windowMs: 60_000,
  maxKeys: 100,
  globalLimit: 1_000,
});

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
    const { app, reports } = testApp({}, { voiceEscalationThrottle: throttleWith(1) });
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

  it('checks that used up their limit do not take the ticket away', async () => {
    const { app, reports } = testApp({}, { voiceTenantThrottle: throttleWith(1) });
    try {
      const callId = fakeProviderId('call_escalate_own_limit');
      expect((await checkOpening(app, callId)).json()).toMatchObject({ ok: true });
      expect((await checkOpening(app, callId)).json()).toMatchObject({
        next_step: 'hand_to_human',
      });
      const handedOver = await escalate(app, callId);
      expect(handedOver.statusCode).toBe(200);
      expect(handedOver.json()).toMatchObject({ ok: true, result: { has_callback_number: 'ja' } });
    } finally {
      await app.close();
    }
    expect(reports).toEqual([]);
  });

  it('a handover does not count against the checks of the call', async () => {
    const { app } = testApp({}, { voiceTenantThrottle: throttleWith(1) });
    try {
      const callId = fakeProviderId('call_escalate_first');
      expect((await escalate(app, callId)).statusCode).toBe(200);
      expect((await checkOpening(app, callId)).json()).toMatchObject({ ok: true });
    } finally {
      await app.close();
    }
  });

  it('the limit of one call leaves room for the retry, not for a loop', () => {
    expect(DEFAULT_VOICE_ESCALATION_THROTTLE.limit).toBeGreaterThanOrEqual(2);
    expect(DEFAULT_VOICE_ESCALATION_THROTTLE.limit).toBeLessThan(10);
  });

  // Der Anbieter wiederholt einmal; danach stellt die KI ohne Zettel durch.
  it('the second failure of a call is reported on its own, once', async () => {
    const { app, reports, lines } = testApp({
      checkPortFor: (tenant) => ({
        ...tenantCheckPort(tenant),
        openCallbackTicket: async () => ({ unavailable: 'conversation_busy' }),
      }),
    });
    const lostReports = (): ErrorReport[] => reports.filter((report) => report.kind === LOST);
    const first = fakeProviderId('call_escalate_lost');
    try {
      expectUnavailable(await escalate(app, first));
      // Ein anderer Anruf scheitert zum ersten Mal: Das ist noch kein verlorener Zettel.
      expectUnavailable(await escalate(app, fakeProviderId('call_escalate_other')));
      expect(lostReports()).toEqual([]);

      expectUnavailable(await escalate(app, first));
      expect(lostReports()).toEqual([
        expect.objectContaining({ kind: LOST, error_type: 'call_busy', tenant_id: tenantA }),
      ]);

      expectUnavailable(await escalate(app, first));
      expect(lostReports()).toHaveLength(1);
    } finally {
      await app.close();
    }
    expect(logEntries(lines).filter((line) => line['event'] === 'voice.ticket_lost')).toEqual([
      expect.objectContaining({ call_id: first, tenant_id: tenantA, reason: 'call_busy' }),
    ]);
    expectNoPersonalData(lines, reports);
  });

  it('counts the attempts of a call also when the restaurant was not known the first time', async () => {
    const { app, reports } = testApp({
      checkPortFor: (tenant) => ({
        ...tenantCheckPort(tenant),
        openCallbackTicket: async () => ({ unavailable: 'conversation_busy' }),
      }),
    });
    try {
      const callId = fakeProviderId('call_escalate_late_agent');
      expectUnavailable(await escalate(app, callId, fakeProviderId('agent_unbekannt')));
      expectUnavailable(await escalate(app, callId));
    } finally {
      await app.close();
    }
    expect(reports.filter((report) => report.kind === LOST)).toHaveLength(1);
  });

  it('a ticket between two failures: the later one counts as the first again', async () => {
    let busy = true;
    const { app, reports } = testApp({
      checkPortFor: (tenant) => {
        const port = tenantCheckPort(tenant);
        return {
          ...port,
          openCallbackTicket: async (request, ctx) =>
            busy ? { unavailable: 'conversation_busy' } : port.openCallbackTicket(request, ctx),
        };
      },
    });
    try {
      const callId = fakeProviderId('call_escalate_recovered');
      expectUnavailable(await escalate(app, callId));
      busy = false;
      expect((await escalate(app, callId)).statusCode).toBe(200);
      busy = true;
      expectUnavailable(await escalate(app, callId));
    } finally {
      await app.close();
    }
    expect(reports.filter((report) => report.kind === LOST)).toEqual([]);
  });
});
