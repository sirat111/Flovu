import { resolveVoiceAgent, sql, type Tx } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  seedOpeningHours,
  seedTenant,
  seedVoiceAgent,
  voiceCallDecisionOf,
  voiceCallsAsText,
  type DbClient,
} from '@fluvo/db/testing';
import type { ErrorReport } from '@fluvo/schemas';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import type { VoiceOptions } from '../src/routes/voice-retell.js';
import type {
  InboundPortContext,
  VoiceInboundOptions,
} from '../src/routes/voice-retell-inbound.js';
import { movableClock, type MovableClock } from './helpers/clock.js';
import {
  FAKE_PHONE,
  FAKE_PHONE_OTHER,
  KEY_FOREIGN,
  RETELL_EVENTS_URL,
  RETELL_KEYS,
  RETELL_SOURCE_IPS,
  collectingLog,
  fingerprint,
  logEntries,
  phoneSpellings,
  postRetell,
  retellCall,
} from './helpers/retell.js';

// Eingang vor dem Abheben (`POST /api/voice/retell/call-inbound`), ohne Retell-Konto mit selbst signierten Bodies.
// Quelle (403) und Signatur (401) vor dem Lesen des Inhalts; danach immer 200, bei Frist, Fehler oder unlesbarem Inhalt
// leer. Zuordnung ueber die Agent-ID mit Rolle, Entscheidung in fester Reihenfolge, je Anruf-ID einmal (K28). Die
// Naehte zu KI-Schalter, zweiter Nummer und Tablet kommen herein. Nie eine Rufnummer des Anrufers in Antwort, Datenbank
// oder Log. Erfundene Daten, Nummern aus `+49 30 23125 0xx`.

const RETELL_CALL_INBOUND_URL = '/api/voice/retell/call-inbound';
// Dienstag, 11:00 in Berlin; geoeffnet 10:00–22:00 an jedem Tag.
const T0 = new Date('2026-12-01T10:00:00.000Z');
// Dienstag, 23:30 in Berlin.
const AFTER_CLOSING = new Date('2026-12-01T22:30:00.000Z');
const TEN_MINUTES_MS = 10 * 60_000;
const EMPTY = '{"call_inbound":{}}';
const REJECT = '{"call_inbound":{"reject":true}}';
const PAYMENT_TEXT = 'Bezahlt wird bar beim Fahrer.';
const ORDER_TYPES = 'pickup,delivery';
const HIDDEN_PHONE = '+493023125044';
const SIP_MARKER = 'SIP-KOPFZEILE-7Q3Z';

let migrator: DbClient;

// Ein erfundenes Restaurant mit Oeffnungszeiten, Bestell- und Notfall-Agent und dem Zustand seiner Naehte.
interface Shop {
  readonly tenantId: string;
  readonly orderAgent: string;
  readonly fallbackAgent: string;
  readonly transferPhone: string | null;
  aiActive: boolean;
  deviceReachable: boolean;
}

const shops = new Map<string, Shop>();
let shopCount = 0;

async function newShop(
  opts: {
    readonly transferPhone?: string | null;
    readonly withFallback?: boolean;
    readonly orderRevoked?: boolean;
  } = {},
): Promise<Shop> {
  shopCount += 1;
  const tenantId = (
    await seedTenant(migrator, { name: `Test-Pizzeria Abheben ${shopCount} (erfunden)` })
  ).id;
  for (let weekday = 0; weekday <= 6; weekday += 1) {
    await seedOpeningHours(migrator, tenantId, { weekday, openTime: '10:00', closeTime: '22:00' });
  }
  const orderAgent = (
    await seedVoiceAgent(
      migrator,
      tenantId,
      opts.orderRevoked === true ? { revokedAt: new Date('2026-11-20T08:00:00.000Z') } : {},
    )
  ).providerAgentId;
  const fallbackAgent =
    opts.withFallback === false
      ? fakeProviderId('agent_nie_angelegt')
      : (await seedVoiceAgent(migrator, tenantId, { role: 'fallback' })).providerAgentId;
  const shop: Shop = {
    tenantId,
    orderAgent,
    fallbackAgent,
    transferPhone:
      opts.transferPhone === undefined ? `+4930231250${70 + (shopCount % 10)}` : opts.transferPhone,
    aiActive: true,
    deviceReachable: true,
  };
  shops.set(tenantId, shop);
  return shop;
}

function shopOf(ctx: InboundPortContext): Shop {
  const shop = shops.get(ctx.tenantId);
  if (shop === undefined) throw new Error('port asked for an unknown restaurant');
  return shop;
}

function ports(overrides: Partial<VoiceInboundOptions> = {}): VoiceInboundOptions {
  return {
    isAiIntakeActive: async (_tx, ctx) => shopOf(ctx).aiActive,
    readTransferPhone: async (_tx, ctx) => shopOf(ctx).transferPhone,
    isIntakeDeviceReachable: async (_tx, ctx) => shopOf(ctx).deviceReachable,
    readCallDetails: async () => ({ payment_text: PAYMENT_TEXT, order_types_now: ORDER_TYPES }),
    ...overrides,
  };
}

// Eine `sleep`-Naht, die nur beim Abbruch der Frist aufloest, nie von selbst: So gewinnt die Frist nie, und ein Test,
// der eine Entscheidung erwartet, haengt nicht von der Laufzeit ab (testing.md). Die Frist-Tests reichen ihre eigene,
// gesteuerte Naht herein und ueberschreiben diese.
function holdUntilAborted(_ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

function buildInboundApp(
  clock: MovableClock,
  voice: Partial<VoiceOptions> = {},
  overrides: Partial<BuildAppOptions> = {},
): FastifyInstance {
  return buildApp({
    deps: clock.deps,
    voice: {
      retellApiKeys: RETELL_KEYS,
      retellSourceIps: RETELL_SOURCE_IPS,
      inbound: ports(),
      sleep: holdUntilAborted,
      ...voice,
    },
    ...overrides,
  });
}

function inboundBody(
  callId: string,
  agentId: string | undefined,
  extra: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    event: 'call_inbound',
    call_inbound: {
      call_id: callId,
      ...(agentId === undefined ? {} : { agent_id: agentId }),
      agent_version: 1,
      from_number: FAKE_PHONE,
      to_number: FAKE_PHONE_OTHER,
      ...extra,
    },
  });
}

function ask(
  app: FastifyInstance,
  clock: MovableClock,
  callId: string,
  agentId: string | undefined,
  extra: Record<string, unknown> = {},
): Promise<LightMyRequestResponse> {
  return postRetell(app, RETELL_CALL_INBOUND_URL, {
    raw: inboundBody(callId, agentId, extra),
    ts: clock.deps.now().getTime(),
  });
}

function endCall(
  app: FastifyInstance,
  clock: MovableClock,
  callId: string,
  agentId: string,
): Promise<LightMyRequestResponse> {
  const now = clock.deps.now().getTime();
  return postRetell(app, RETELL_EVENTS_URL, {
    raw: JSON.stringify({
      event: 'call_ended',
      call: retellCall(callId, agentId, {
        start_timestamp: now - 60_000,
        end_timestamp: now,
        duration_ms: 60_000,
        disconnection_reason: 'user_hangup',
      }),
    }),
    ts: now,
  });
}

function expectEmpty(res: LightMyRequestResponse): void {
  expect(res.statusCode).toBe(200);
  expect(res.rawPayload.toString('utf8')).toBe(EMPTY);
}

function answerOf(res: LightMyRequestResponse): unknown {
  expect(res.statusCode).toBe(200);
  expect(res.rawPayload.toString('utf8')).not.toContain('agent_override');
  return JSON.parse(res.rawPayload.toString('utf8'));
}

function acceptedBy(agentId: string): unknown {
  return { call_inbound: { override_agent_id: agentId } };
}

function overrideOf(res: LightMyRequestResponse): unknown {
  const answer = answerOf(res);
  if (typeof answer !== 'object' || answer === null) return undefined;
  const inner: unknown = Reflect.get(answer, 'call_inbound');
  if (typeof inner !== 'object' || inner === null) return undefined;
  return Reflect.get(inner, 'override_agent_id');
}

function expectNoCallerNumber(text: string, phone: string = FAKE_PHONE): void {
  for (const spelling of phoneSpellings(phone)) expect(text).not.toContain(spelling);
}

beforeAll(async () => {
  migrator = await connectMigrator();
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('POST /api/voice/retell/call-inbound — source and signature before the content', () => {
  let orderAgent: string;
  let tenantId: string;

  beforeAll(async () => {
    tenantId = (await seedTenant(migrator, { name: 'Test-Pizzeria Abheben Tor (erfunden)' })).id;
    orderAgent = (await seedVoiceAgent(migrator, tenantId)).providerAgentId;
  });

  it('a foreign source gets 403 before its body is read or an agent resolved', async () => {
    const clock = movableClock(T0);
    let resolved = 0;
    const app = buildInboundApp(clock, {
      resolveAgent: async (provider, agentId) => {
        resolved += 1;
        return resolveVoiceAgent(provider, agentId);
      },
    });
    try {
      const res = await postRetell(app, RETELL_CALL_INBOUND_URL, {
        raw: 'kein json',
        ts: T0.getTime(),
        ip: '203.0.113.9',
      });
      expect(res.statusCode).toBe(403);
      expect(resolved).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('a wrong or missing signature gets 401 before an agent is resolved, and records nothing', async () => {
    const clock = movableClock(T0);
    let resolved = 0;
    const app = buildInboundApp(clock, {
      resolveAgent: async (provider, agentId) => {
        resolved += 1;
        return resolveVoiceAgent(provider, agentId);
      },
    });
    const callId = fakeProviderId('call_in_sig');
    try {
      const wrongKey = await postRetell(app, RETELL_CALL_INBOUND_URL, {
        raw: inboundBody(callId, orderAgent),
        key: KEY_FOREIGN,
        ts: T0.getTime(),
      });
      const missing = await postRetell(app, RETELL_CALL_INBOUND_URL, {
        raw: inboundBody(callId, orderAgent),
        header: null,
        ts: T0.getTime(),
      });
      expect(wrongKey.statusCode).toBe(401);
      expect(fingerprint(missing)).toBe(fingerprint(wrongKey));
      expect(resolved).toBe(0);
      expect(await voiceCallDecisionOf(migrator, tenantId, callId)).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it('without the ports the route does not exist', async () => {
    const clock = movableClock(T0);
    const app = buildApp({
      deps: clock.deps,
      voice: { retellApiKeys: RETELL_KEYS, retellSourceIps: RETELL_SOURCE_IPS },
    });
    try {
      const res = await ask(app, clock, fakeProviderId('call_in_off'), orderAgent);
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
});

describe('POST /api/voice/retell/call-inbound — anything unusable answers empty with 200', () => {
  let app: FastifyInstance;
  let clock: MovableClock;
  let tenantId: string;
  let revokedAgent: string;

  beforeAll(async () => {
    clock = movableClock(T0);
    app = buildInboundApp(clock);
    tenantId = (await seedTenant(migrator, { name: 'Test-Pizzeria Abheben Leer (erfunden)' })).id;
    revokedAgent = (
      await seedVoiceAgent(migrator, tenantId, { revokedAt: new Date('2026-11-20T08:00:00.000Z') })
    ).providerAgentId;
  });

  afterAll(async () => {
    await app.close();
  });

  it('a signed body that is no JSON', async () => {
    expectEmpty(
      await postRetell(app, RETELL_CALL_INBOUND_URL, { raw: 'kein json', ts: T0.getTime() }),
    );
  });

  it('a signed body of another form', async () => {
    for (const raw of [
      JSON.stringify({ event: 'call_started', call: {} }),
      JSON.stringify({ event: 'call_inbound' }),
      JSON.stringify({ event: 'call_inbound', call_inbound: { call_id: 'mit leerzeichen' } }),
    ]) {
      expectEmpty(await postRetell(app, RETELL_CALL_INBOUND_URL, { raw, ts: T0.getTime() }));
    }
  });

  it('a number without an agent', async () => {
    expectEmpty(await ask(app, clock, fakeProviderId('call_in_none'), undefined));
  });

  it('a body above the tight inbound limit is refused and answered empty', async () => {
    const oversized = JSON.stringify({
      event: 'call_inbound',
      call_inbound: { call_id: 'x', agent_id: 'y', from_number: 'A'.repeat(17_000) },
    });
    expect(oversized.length).toBeGreaterThan(16 * 1024);
    expectEmpty(
      await postRetell(app, RETELL_CALL_INBOUND_URL, { raw: oversized, ts: T0.getTime() }),
    );
  });

  it('an unknown and a revoked agent alike, and nothing is recorded', async () => {
    const unknownCall = fakeProviderId('call_in_unknown');
    const revokedCall = fakeProviderId('call_in_revoked');
    const unknown = await ask(app, clock, unknownCall, fakeProviderId('agent_unbekannt'));
    const revoked = await ask(app, clock, revokedCall, revokedAgent);
    expectEmpty(unknown);
    expect(fingerprint(revoked)).toBe(fingerprint(unknown));
    expect(await voiceCallDecisionOf(migrator, tenantId, revokedCall)).toBeUndefined();
  });
});

describe('POST /api/voice/retell/call-inbound — an unusable signed body is logged and reported', () => {
  function reportingApp(reports: ErrorReport[], lines: string[], clock: MovableClock) {
    return buildInboundApp(
      clock,
      {},
      {
        log: collectingLog(lines),
        errorReporter: () => ({ report: (report) => void reports.push(report) }),
      },
    );
  }

  it('a signed body that is no JSON: one log line, one report, empty answer, throttled', async () => {
    const reports: ErrorReport[] = [];
    const lines: string[] = [];
    const clock = movableClock(T0);
    const app = reportingApp(reports, lines, clock);
    try {
      expectEmpty(
        await postRetell(app, RETELL_CALL_INBOUND_URL, { raw: 'kein json', ts: T0.getTime() }),
      );
      expectEmpty(
        await postRetell(app, RETELL_CALL_INBOUND_URL, { raw: 'auch kein json', ts: T0.getTime() }),
      );
    } finally {
      await app.close();
    }
    expect(reports.filter((r) => r.kind === 'server.voice_inbound_unusable')).toEqual([
      expect.objectContaining({
        kind: 'server.voice_inbound_unusable',
        route: RETELL_CALL_INBOUND_URL,
        error_type: 'unreadable',
      }),
    ]);
    expect(logEntries(lines).filter((e) => e['event'] === 'voice.inbound_unusable')).toHaveLength(
      1,
    );
  });

  it('a signed body of another form is reported too, without the content', async () => {
    const reports: ErrorReport[] = [];
    const lines: string[] = [];
    const clock = movableClock(T0);
    const app = reportingApp(reports, lines, clock);
    try {
      expectEmpty(
        await postRetell(app, RETELL_CALL_INBOUND_URL, {
          raw: JSON.stringify({
            event: 'call_inbound',
            call_inbound: { call_id: 'mit leerzeichen' },
          }),
          ts: T0.getTime(),
        }),
      );
    } finally {
      await app.close();
    }
    expect(reports.filter((r) => r.kind === 'server.voice_inbound_unusable')).toEqual([
      expect.objectContaining({
        kind: 'server.voice_inbound_unusable',
        route: RETELL_CALL_INBOUND_URL,
        error_type: 'malformed',
      }),
    ]);
    expect(logEntries(lines).filter((e) => e['event'] === 'voice.inbound_unusable')).toHaveLength(
      1,
    );
    expect(JSON.stringify(reports)).not.toContain('mit leerzeichen');
    expect(lines.join('\n')).not.toContain('mit leerzeichen');
  });
});

describe('POST /api/voice/retell/call-inbound — the order agent with the details of the restaurant', () => {
  it('accepts with the order agent and all variables, and records the decision', async () => {
    const shop = await newShop();
    const clock = movableClock(T0);
    const app = buildInboundApp(clock);
    const callId = fakeProviderId('call_in_ok');
    try {
      const res = await ask(app, clock, callId, shop.fallbackAgent);
      expect(res.headers['content-type']).toMatch(/^application\/json/);
      expect(answerOf(res)).toEqual({
        call_inbound: {
          override_agent_id: shop.orderAgent,
          dynamic_variables: {
            caller_number_known: 'ja',
            payment_text: PAYMENT_TEXT,
            transfer_number: shop.transferPhone,
            open_until: '22:00',
            order_types_now: ORDER_TYPES,
            quote_id: '',
          },
        },
      });
      expectNoCallerNumber(res.rawPayload.toString('utf8'));
      expect(await voiceCallDecisionOf(migrator, shop.tenantId, callId)).toBe('accept_order');
    } finally {
      await app.close();
    }
  });

  it('without the port for payment and order types, both are fixed texts', async () => {
    const shop = await newShop();
    const clock = movableClock(T0);
    const { isAiIntakeActive, readTransferPhone, isIntakeDeviceReachable } = ports();
    const app = buildInboundApp(clock, {
      inbound: { isAiIntakeActive, readTransferPhone, isIntakeDeviceReachable },
    });
    try {
      const answer = answerOf(
        await ask(app, clock, fakeProviderId('call_in_fixed'), shop.orderAgent),
      );
      expect(answer).toMatchObject({
        call_inbound: {
          override_agent_id: shop.orderAgent,
          dynamic_variables: {
            payment_text: expect.stringMatching(/\S/),
            order_types_now: expect.stringMatching(/^(pickup|delivery)(,(pickup|delivery))?$/),
          },
        },
      });
    } finally {
      await app.close();
    }
  });
});

describe('POST /api/voice/retell/call-inbound — fixed order of the decision', () => {
  it('AI switched off: the fallback agent transfers', async () => {
    const shop = await newShop();
    shop.aiActive = false;
    const clock = movableClock(T0);
    const app = buildInboundApp(clock);
    const callId = fakeProviderId('call_in_ai_off');
    try {
      expect(answerOf(await ask(app, clock, callId, shop.fallbackAgent))).toEqual(
        acceptedBy(shop.fallbackAgent),
      );
      expect(await voiceCallDecisionOf(migrator, shop.tenantId, callId)).toBe('accept_fallback');
    } finally {
      await app.close();
    }
  });

  it('closed, after closing time: the fallback agent transfers', async () => {
    const shop = await newShop();
    const clock = movableClock(AFTER_CLOSING);
    const app = buildInboundApp(clock);
    try {
      expect(
        answerOf(await ask(app, clock, fakeProviderId('call_in_closed'), shop.fallbackAgent)),
      ).toEqual(acceptedBy(shop.fallbackAgent));
    } finally {
      await app.close();
    }
  });

  it('switched to rejecting: AI off and closed are rejected and recorded as such', async () => {
    const off = await newShop();
    off.aiActive = false;
    const closedShop = await newShop();
    const day = movableClock(T0);
    const night = movableClock(AFTER_CLOSING);
    const dayApp = buildInboundApp(day, { inbound: ports({ unavailableAction: 'reject' }) });
    const nightApp = buildInboundApp(night, { inbound: ports({ unavailableAction: 'reject' }) });
    const offCall = fakeProviderId('call_in_reject');
    const closedCall = fakeProviderId('call_in_reject');
    try {
      const offRes = await ask(dayApp, day, offCall, off.fallbackAgent);
      const closedRes = await ask(nightApp, night, closedCall, closedShop.fallbackAgent);
      for (const res of [offRes, closedRes]) {
        expect(res.statusCode).toBe(200);
        expect(res.rawPayload.toString('utf8')).toBe(REJECT);
      }
      expect(await voiceCallDecisionOf(migrator, off.tenantId, offCall)).toBe('reject');
      expect(await voiceCallDecisionOf(migrator, closedShop.tenantId, closedCall)).toBe('reject');
    } finally {
      await dayApp.close();
      await nightApp.close();
    }
  });

  it('an unreachable tablet goes to the fallback agent, also when rejecting is set', async () => {
    const shop = await newShop();
    shop.deviceReachable = false;
    const clock = movableClock(T0);
    const app = buildInboundApp(clock, { inbound: ports({ unavailableAction: 'reject' }) });
    try {
      expect(
        answerOf(await ask(app, clock, fakeProviderId('call_in_tablet'), shop.orderAgent)),
      ).toEqual(acceptedBy(shop.fallbackAgent));
    } finally {
      await app.close();
    }
  });

  it('without a second number the answer is empty, recorded, and one log line without a number', async () => {
    const shop = await newShop({ transferPhone: null });
    const clock = movableClock(T0);
    const lines: string[] = [];
    const app = buildInboundApp(clock, {}, { log: collectingLog(lines) });
    const first = fakeProviderId('call_in_no_transfer');
    try {
      expectEmpty(await ask(app, clock, first, shop.fallbackAgent));
      expectEmpty(await ask(app, clock, fakeProviderId('call_in_no_transfer'), shop.fallbackAgent));
      expect(await voiceCallDecisionOf(migrator, shop.tenantId, first)).toBe('empty');
    } finally {
      await app.close();
    }
    const missing = logEntries(lines).filter(
      (entry) => entry['event'] === 'voice.transfer_phone_missing',
    );
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({ tenant_id: shop.tenantId });
    expectNoCallerNumber(lines.join('\n'));
  });
});

describe('POST /api/voice/retell/call-inbound — flood limit of five order calls per restaurant', () => {
  async function fill(
    app: FastifyInstance,
    clock: MovableClock,
    shop: Shop,
    count: number,
  ): Promise<string[]> {
    const calls: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const callId = fakeProviderId('call_in_flood');
      expect(overrideOf(await ask(app, clock, callId, shop.fallbackAgent))).toBe(shop.orderAgent);
      calls.push(callId);
    }
    return calls;
  }

  it('the sixth call goes to the fallback agent; the end of a call frees a place', async () => {
    const shop = await newShop();
    const clock = movableClock(T0);
    const app = buildInboundApp(clock);
    try {
      const calls = await fill(app, clock, shop, 5);
      const sixth = fakeProviderId('call_in_flood');
      expect(answerOf(await ask(app, clock, sixth, shop.fallbackAgent))).toEqual(
        acceptedBy(shop.fallbackAgent),
      );
      expect(await voiceCallDecisionOf(migrator, shop.tenantId, sixth)).toBe('accept_fallback');
      const ended = await endCall(app, clock, calls[0] ?? '', shop.orderAgent);
      expect(ended.statusCode).toBe(204);
      expect(
        overrideOf(await ask(app, clock, fakeProviderId('call_in_flood'), shop.fallbackAgent)),
      ).toBe(shop.orderAgent);
    } finally {
      await app.close();
    }
  });

  it('a call without an end stops counting after ten minutes', async () => {
    const shop = await newShop();
    const clock = movableClock(T0);
    const app = buildInboundApp(clock);
    try {
      await fill(app, clock, shop, 5);
      clock.advance(TEN_MINUTES_MS - 1);
      expect(
        overrideOf(await ask(app, clock, fakeProviderId('call_in_flood'), shop.fallbackAgent)),
      ).toBe(shop.fallbackAgent);
      clock.advance(1);
      expect(
        overrideOf(await ask(app, clock, fakeProviderId('call_in_flood'), shop.fallbackAgent)),
      ).toBe(shop.orderAgent);
    } finally {
      await app.close();
    }
  });

  it('a full restaurant does not slow down another', async () => {
    const a = await newShop();
    const b = await newShop();
    const clock = movableClock(T0);
    const app = buildInboundApp(clock);
    try {
      await fill(app, clock, a, 5);
      expect(overrideOf(await ask(app, clock, fakeProviderId('call_in_flood'), a.orderAgent))).toBe(
        a.fallbackAgent,
      );
      await fill(app, clock, b, 5);
    } finally {
      await app.close();
    }
  });

  it('a fallback call does not count: the seventh call still goes to the fallback agent until one ends', async () => {
    const shop = await newShop();
    const clock = movableClock(T0);
    const app = buildInboundApp(clock);
    try {
      const calls = await fill(app, clock, shop, 5);
      for (let i = 0; i < 3; i += 1) {
        expect(
          overrideOf(await ask(app, clock, fakeProviderId('call_in_flood'), shop.fallbackAgent)),
        ).toBe(shop.fallbackAgent);
      }
      await endCall(app, clock, calls[1] ?? '', shop.orderAgent);
      await fill(app, clock, shop, 1);
    } finally {
      await app.close();
    }
  });

  it('two calls racing for the last free place: exactly one gets the order agent', async () => {
    const shop = await newShop();
    const clock = movableClock(T0);
    const app = buildInboundApp(clock);
    try {
      await fill(app, clock, shop, 4);
      const [first, second] = await Promise.all([
        ask(app, clock, fakeProviderId('call_in_race'), shop.fallbackAgent),
        ask(app, clock, fakeProviderId('call_in_race'), shop.fallbackAgent),
      ]);
      const overrides = [overrideOf(first), overrideOf(second)].sort();
      expect(overrides).toEqual([shop.fallbackAgent, shop.orderAgent].sort());
      // Genau fuenf Plaetze belegt: Ein sechster Anruf bekommt jetzt den Notfall-Agenten.
      expect(
        overrideOf(await ask(app, clock, fakeProviderId('call_in_race'), shop.fallbackAgent)),
      ).toBe(shop.fallbackAgent);
    } finally {
      await app.close();
    }
  });
});

describe('POST /api/voice/retell/call-inbound — the same call id gets the same answer', () => {
  it('a retry gets the same bytes, even when the state changed in between, and is counted once', async () => {
    const shop = await newShop();
    const clock = movableClock(T0);
    const app = buildInboundApp(clock);
    const retried = fakeProviderId('call_in_retry');
    try {
      const first = await ask(app, clock, retried, shop.fallbackAgent);
      expect(overrideOf(first)).toBe(shop.orderAgent);
      shop.deviceReachable = false;
      const again = await ask(app, clock, retried, shop.fallbackAgent);
      expect(fingerprint(again)).toBe(fingerprint(first));
      shop.deviceReachable = true;
      for (let i = 0; i < 4; i += 1) {
        expect(
          overrideOf(await ask(app, clock, fakeProviderId('call_in_retry'), shop.fallbackAgent)),
        ).toBe(shop.orderAgent);
      }
      expect(
        overrideOf(await ask(app, clock, fakeProviderId('call_in_retry'), shop.fallbackAgent)),
      ).toBe(shop.fallbackAgent);
      expect(await voiceCallDecisionOf(migrator, shop.tenantId, retried)).toBe('accept_order');
    } finally {
      await app.close();
    }
  });

  it('a retry that reaches another server process answers with the recorded decision', async () => {
    const shop = await newShop();
    const clock = movableClock(T0);
    const callId = fakeProviderId('call_in_retry_other');
    const firstApp = buildInboundApp(clock);
    let first: LightMyRequestResponse;
    try {
      first = await ask(firstApp, clock, callId, shop.fallbackAgent);
      expect(overrideOf(first)).toBe(shop.orderAgent);
    } finally {
      await firstApp.close();
    }
    shop.deviceReachable = false;
    const secondApp = buildInboundApp(clock);
    try {
      const again = await ask(secondApp, clock, callId, shop.fallbackAgent);
      expect(fingerprint(again)).toBe(fingerprint(first));
    } finally {
      await secondApp.close();
    }
  });
});

describe('POST /api/voice/retell/call-inbound — two restaurants', () => {
  it('an agent of A always gives agents of A, never those of B, and the ports ask under A', async () => {
    const a = await newShop();
    const b = await newShop();
    const clock = movableClock(T0);
    const asked: { readonly ctx: string; readonly tx: string }[] = [];
    const tenantOfTx = async (tx: Tx): Promise<string> => {
      const res = await tx.execute<{ tenant: string }>(
        sql`select current_setting('app.tenant_id') as tenant`,
      );
      return res.rows[0]?.tenant ?? '';
    };
    const app = buildInboundApp(clock, {
      inbound: ports({
        isAiIntakeActive: async (tx, ctx) => {
          asked.push({ ctx: ctx.tenantId, tx: await tenantOfTx(tx) });
          return shopOf(ctx).aiActive;
        },
      }),
    });
    try {
      for (const agent of [a.orderAgent, a.fallbackAgent]) {
        expect(overrideOf(await ask(app, clock, fakeProviderId('call_in_two'), agent))).toBe(
          a.orderAgent,
        );
      }
      b.deviceReachable = false;
      expect(overrideOf(await ask(app, clock, fakeProviderId('call_in_two'), b.orderAgent))).toBe(
        b.fallbackAgent,
      );
      expect(asked).toEqual([
        { ctx: a.tenantId, tx: a.tenantId },
        { ctx: a.tenantId, tx: a.tenantId },
        { ctx: b.tenantId, tx: b.tenantId },
      ]);
    } finally {
      await app.close();
    }
  });

  it('A without an active order agent answers empty, never with the agent of B', async () => {
    const a = await newShop({ orderRevoked: true });
    const b = await newShop();
    const clock = movableClock(T0);
    const app = buildInboundApp(clock);
    try {
      const res = await ask(app, clock, fakeProviderId('call_in_two'), a.fallbackAgent);
      expectEmpty(res);
      expect(res.rawPayload.toString('utf8')).not.toContain(b.orderAgent);
    } finally {
      await app.close();
    }
  });

  it('a call id of A cannot be taken over by B: B answers empty and A keeps its decision', async () => {
    const a = await newShop();
    const b = await newShop();
    const clock = movableClock(T0);
    const app = buildInboundApp(clock);
    const callId = fakeProviderId('call_in_two_same');
    try {
      expect(overrideOf(await ask(app, clock, callId, a.fallbackAgent))).toBe(a.orderAgent);
      const foreign = await ask(app, clock, callId, b.fallbackAgent);
      expectEmpty(foreign);
      expect(await voiceCallDecisionOf(migrator, a.tenantId, callId)).toBe('accept_order');
      expect(await voiceCallDecisionOf(migrator, b.tenantId, callId)).toBeUndefined();
    } finally {
      await app.close();
    }
  });
});

describe('POST /api/voice/retell/call-inbound — no caller number anywhere', () => {
  it('a number hidden in the SIP headers appears neither in the answer, nor in the database, nor in the log', async () => {
    const shop = await newShop();
    const clock = movableClock(T0);
    const lines: string[] = [];
    const app = buildInboundApp(clock, {}, { log: collectingLog(lines) });
    const callId = fakeProviderId('call_in_hidden');
    try {
      const res = await ask(app, clock, callId, shop.fallbackAgent, {
        from_number: 'anonymous',
        custom_sip_headers: {
          'P-Asserted-Identity': `<sip:${HIDDEN_PHONE}@sip.example.invalid>`,
          'X-Unecht-Marker': SIP_MARKER,
        },
      });
      expect(answerOf(res)).toMatchObject({
        call_inbound: {
          override_agent_id: shop.orderAgent,
          dynamic_variables: { caller_number_known: 'nein' },
        },
      });
      const stored = await voiceCallsAsText(migrator, shop.tenantId);
      for (const text of [res.rawPayload.toString('utf8'), stored, lines.join('\n')]) {
        expectNoCallerNumber(text, HIDDEN_PHONE);
        expect(text).not.toContain(SIP_MARKER);
        expect(text).not.toContain('sip.example');
      }
    } finally {
      await app.close();
    }
    expect(lines.length).toBeGreaterThan(0);
  });

  it('a sent caller number appears neither in the database nor in the log', async () => {
    const shop = await newShop();
    const clock = movableClock(T0);
    const lines: string[] = [];
    const app = buildInboundApp(clock, {}, { log: collectingLog(lines) });
    try {
      const res = await ask(app, clock, fakeProviderId('call_in_sent'), shop.fallbackAgent);
      expect(overrideOf(res)).toBe(shop.orderAgent);
      expectNoCallerNumber(res.rawPayload.toString('utf8'));
      expectNoCallerNumber(await voiceCallsAsText(migrator, shop.tenantId));
      expectNoCallerNumber(lines.join('\n'));
    } finally {
      await app.close();
    }
    expect(logEntries(lines).filter((entry) => entry['event'] === 'voice.call_inbound')).toEqual([
      expect.objectContaining({ tenant_id: shop.tenantId, decision: 'accept_order' }),
    ]);
  });
});

describe('POST /api/voice/retell/call-inbound — deadline and errors answer empty', () => {
  it('answers empty when the deadline of one second passes', async () => {
    const shop = await newShop();
    const clock = movableClock(T0);
    const sleeps: number[] = [];
    let reachPort: () => void = () => {};
    const portReached = new Promise<void>((resolve) => {
      reachPort = resolve;
    });
    let releasePort: () => void = () => {};
    const portReleased = new Promise<void>((resolve) => {
      releasePort = resolve;
    });
    const app = buildInboundApp(clock, {
      // Die Frist laeuft ab, sobald die Naht erreicht ist; die Naht antwortet erst danach.
      sleep: async (ms) => {
        sleeps.push(ms);
        await portReached;
      },
      inbound: ports({
        isAiIntakeActive: async () => {
          reachPort();
          await portReleased;
          return true;
        },
      }),
    });
    const callId = fakeProviderId('call_in_late');
    try {
      const res = await ask(app, clock, callId, shop.fallbackAgent);
      expectEmpty(res);
      expect(sleeps).toContain(1_000);
    } finally {
      releasePort();
      await app.close();
    }
    // Nach der Frist haelt der Server nichts mehr fest: Der Platz in der Flut-Bremse und die Entscheidung bleiben leer.
    expect(await voiceCallDecisionOf(migrator, shop.tenantId, callId)).toBeUndefined();
  });

  it('answers empty when a port fails, as with a database error', async () => {
    const shop = await newShop();
    const clock = movableClock(T0);
    const app = buildInboundApp(clock, {
      inbound: ports({
        isIntakeDeviceReachable: async () => {
          throw new Error('erfundener Datenbankfehler');
        },
      }),
    });
    try {
      expectEmpty(await ask(app, clock, fakeProviderId('call_in_error'), shop.fallbackAgent));
    } finally {
      await app.close();
    }
  });

  it('a failing port is reported once and without the caller number, and still records nothing', async () => {
    const shop = await newShop();
    const clock = movableClock(T0);
    const reports: ErrorReport[] = [];
    const app = buildInboundApp(
      clock,
      {
        inbound: ports({
          isIntakeDeviceReachable: async () => {
            throw new Error(`geheim ${FAKE_PHONE}`);
          },
        }),
      },
      { errorReporter: () => ({ report: (report) => void reports.push(report) }) },
    );
    const callId = fakeProviderId('call_in_report');
    try {
      expectEmpty(await ask(app, clock, callId, shop.fallbackAgent));
    } finally {
      await app.close();
    }
    const failures = reports.filter((report) => report.kind === 'server.voice_inbound_failed');
    expect(failures).toEqual([
      expect.objectContaining({
        kind: 'server.voice_inbound_failed',
        route: RETELL_CALL_INBOUND_URL,
      }),
    ]);
    expectNoCallerNumber(JSON.stringify(reports));
    expect(await voiceCallDecisionOf(migrator, shop.tenantId, callId)).toBeUndefined();
  });

  it('a failure after the deadline already won is still reported', async () => {
    const shop = await newShop();
    const clock = movableClock(T0);
    const reports: ErrorReport[] = [];
    let didReport: () => void = () => {};
    const reported = new Promise<void>((resolve) => {
      didReport = resolve;
    });
    let reachPort: () => void = () => {};
    const portReached = new Promise<void>((resolve) => {
      reachPort = resolve;
    });
    let releasePort: () => void = () => {};
    const portReleased = new Promise<void>((resolve) => {
      releasePort = resolve;
    });
    const app = buildInboundApp(
      clock,
      {
        // Die Frist laeuft ab, sobald die Naht erreicht ist; die Naht scheitert erst danach.
        sleep: async () => {
          await portReached;
        },
        inbound: ports({
          isAiIntakeActive: async () => {
            reachPort();
            await portReleased;
            throw new Error('erfundener Datenbankfehler nach der Frist');
          },
        }),
      },
      {
        errorReporter: () => ({
          report: (report) => {
            reports.push(report);
            if (report.kind === 'server.voice_inbound_failed') didReport();
          },
        }),
      },
    );
    const callId = fakeProviderId('call_in_late_fail');
    try {
      expectEmpty(await ask(app, clock, callId, shop.fallbackAgent));
      releasePort();
      await reported;
      expect(reports.filter((r) => r.kind === 'server.voice_inbound_failed')).toHaveLength(1);
      expect(await voiceCallDecisionOf(migrator, shop.tenantId, callId)).toBeUndefined();
    } finally {
      releasePort();
      await app.close();
    }
  });

  it('answers empty when resolving the agent fails', async () => {
    const clock = movableClock(T0);
    const app = buildInboundApp(clock, {
      resolveAgent: async () => {
        throw new Error('erfundener Datenbankfehler');
      },
    });
    try {
      expectEmpty(await ask(app, clock, fakeProviderId('call_in_error'), 'agent_unecht_fehler'));
    } finally {
      await app.close();
    }
  });
});
