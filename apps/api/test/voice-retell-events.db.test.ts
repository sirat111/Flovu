import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  seedTenant,
  seedVoiceAgent,
  voiceCallsAsText,
  voiceCallsOf,
  type DbClient,
} from '@fluvo/db/testing';
import type { ErrorReport } from '@fluvo/schemas';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import { movableClock } from './helpers/clock.js';
import {
  FAKE_PHONE,
  FAKE_PHONE_OTHER,
  KEY_CURRENT,
  KEY_FOREIGN,
  KEY_NEXT,
  RETELL_EVENTS_URL,
  RETELL_FUNCTIONS_URL,
  RETELL_KEYS,
  RETELL_SOURCE_IPS,
  TRANSCRIPT_MARKER,
  collectingLog,
  fingerprint,
  logEntries,
  phoneSpellings,
  postRetell,
  retellCall,
  retellSignature,
  type SignedPost,
} from './helpers/retell.js';

// Anruf-Ereignisse von Retell (`POST /api/voice/retell/events`), ohne Retell-Konto mit selbst signierten Bodies.
// Reihenfolge: Drossel je Quelle → Signatur ueber den rohen Body (401, jede Ablehnung byte-gleich) → JSON und Form
// (400) → Agent (404, unbekannt und widerrufen gleich) → Schreiben (204 ohne Body). Ein Doppel und ein ignoriertes
// Ereignis bekommen 2xx, ein unerwarteter Fehler 5xx, damit Retell es erneut versucht. In `voice_calls`, Log und
// Antwort steht nie eine Rufnummer oder ein Stueck Transkript. Erfundene Daten.

const T0 = new Date('2026-12-01T10:00:00.000Z');
const TS = T0.getTime();
const START_MS = Date.parse('2026-12-01T09:58:00.000Z');
const END_MS = START_MS + 754_000;

let migrator: DbClient;
let tenantA: string;
let tenantB: string;
let agentA: string;
let agentB: string;
let revokedAgentA: string;

function buildVoiceApp(overrides: Partial<BuildAppOptions> = {}): FastifyInstance {
  return buildApp({
    deps: movableClock(T0).deps,
    voice: { retellApiKeys: RETELL_KEYS, retellSourceIps: RETELL_SOURCE_IPS },
    ...overrides,
  });
}

function eventBody(
  event: string,
  callId: string,
  agentId: string,
  extra: Record<string, unknown> = {},
): string {
  return JSON.stringify({ event, call: retellCall(callId, agentId, extra) });
}

function endedBody(callId: string, agentId: string): string {
  return eventBody('call_ended', callId, agentId, {
    end_timestamp: END_MS,
    duration_ms: 754_000,
    disconnection_reason: 'user_hangup',
  });
}

async function callsFor(tenantId: string, callId: string) {
  return (await voiceCallsOf(migrator, tenantId)).filter((row) => row.provider_call_id === callId);
}

function expectNoContent(res: LightMyRequestResponse): void {
  expect(res.statusCode).toBe(204);
  expect(res.rawPayload.length).toBe(0);
}

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Ereignisse A (erfunden)' })).id;
  tenantB = (await seedTenant(migrator, { name: 'Test-Pizzeria Ereignisse B (erfunden)' })).id;
  agentA = (await seedVoiceAgent(migrator, tenantA)).providerAgentId;
  agentB = (await seedVoiceAgent(migrator, tenantB)).providerAgentId;
  revokedAgentA = (
    await seedVoiceAgent(migrator, tenantA, { revokedAt: new Date('2026-11-20T08:00:00.000Z') })
  ).providerAgentId;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('POST /api/voice/retell/events — signed events are recorded once', () => {
  let app: FastifyInstance;

  beforeAll(() => {
    app = buildVoiceApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('records call_started for the restaurant of the agent and answers 204 without body', async () => {
    const callId = fakeProviderId('call_ev');
    const res = await postRetell(app, RETELL_EVENTS_URL, {
      raw: eventBody('call_started', callId, agentA),
      ts: TS,
    });
    expectNoContent(res);
    expect(await callsFor(tenantA, callId)).toEqual([
      expect.objectContaining({ started_at: new Date(START_MS), ended_at: null }),
    ]);
    expect(await callsFor(tenantB, callId)).toEqual([]);
  });

  it('accepts the next key of the list, for a key rotation', async () => {
    const callId = fakeProviderId('call_ev');
    const res = await postRetell(app, RETELL_EVENTS_URL, {
      raw: eventBody('call_started', callId, agentA),
      key: KEY_NEXT,
      ts: TS,
    });
    expectNoContent(res);
    expect(await callsFor(tenantA, callId)).toHaveLength(1);
  });

  it('records call_ended with end and duration in seconds', async () => {
    const callId = fakeProviderId('call_ev');
    await postRetell(app, RETELL_EVENTS_URL, {
      raw: eventBody('call_started', callId, agentA),
      ts: TS,
    });
    expectNoContent(
      await postRetell(app, RETELL_EVENTS_URL, { raw: endedBody(callId, agentA), ts: TS }),
    );
    expect(await callsFor(tenantA, callId)).toEqual([
      expect.objectContaining({ ended_at: new Date(END_MS), duration_seconds: 754 }),
    ]);
  });

  it('the same event twice is answered 2xx both times and counted once', async () => {
    const callId = fakeProviderId('call_ev');
    const started = eventBody('call_started', callId, agentA);
    expectNoContent(await postRetell(app, RETELL_EVENTS_URL, { raw: started, ts: TS }));
    expectNoContent(await postRetell(app, RETELL_EVENTS_URL, { raw: started, ts: TS + 1_000 }));
    const ended = endedBody(callId, agentA);
    expectNoContent(await postRetell(app, RETELL_EVENTS_URL, { raw: ended, ts: TS }));
    const laterEnd = eventBody('call_ended', callId, agentA, {
      end_timestamp: END_MS + 60_000,
      duration_ms: 814_000,
    });
    expectNoContent(await postRetell(app, RETELL_EVENTS_URL, { raw: laterEnd, ts: TS }));
    expect(await callsFor(tenantA, callId)).toEqual([
      expect.objectContaining({ ended_at: new Date(END_MS), duration_seconds: 754 }),
    ]);
  });

  it('an end that arrives before its start is recorded', async () => {
    const callId = fakeProviderId('call_ev');
    expectNoContent(
      await postRetell(app, RETELL_EVENTS_URL, { raw: endedBody(callId, agentA), ts: TS }),
    );
    expectNoContent(
      await postRetell(app, RETELL_EVENTS_URL, {
        raw: eventBody('call_started', callId, agentA),
        ts: TS,
      }),
    );
    expect(await callsFor(tenantA, callId)).toEqual([
      expect.objectContaining({ started_at: new Date(START_MS), ended_at: new Date(END_MS) }),
    ]);
  });

  it('call_ended without call_started and without a start creates the row with end and duration', async () => {
    const callId = fakeProviderId('call_ev');
    const call = retellCall(callId, agentA, { end_timestamp: END_MS, duration_ms: 754_000 });
    delete call['start_timestamp'];
    expectNoContent(
      await postRetell(app, RETELL_EVENTS_URL, {
        raw: JSON.stringify({ event: 'call_ended', call }),
        ts: TS,
      }),
    );
    expect(await callsFor(tenantA, callId)).toEqual([
      expect.objectContaining({
        started_at: null,
        ended_at: new Date(END_MS),
        duration_seconds: 754,
      }),
    ]);
  });

  it('answers 2xx to any other event and records nothing', async () => {
    const callId = fakeProviderId('call_ev');
    const res = await postRetell(app, RETELL_EVENTS_URL, {
      raw: eventBody('call_analyzed', callId, agentA, {
        call_analysis: { summary: TRANSCRIPT_MARKER },
      }),
      ts: TS,
    });
    expect(res.statusCode).toBeGreaterThanOrEqual(200);
    expect(res.statusCode).toBeLessThan(300);
    expect(await callsFor(tenantA, callId)).toEqual([]);
  });

  it('records a web call, which carries no phone numbers', async () => {
    const callId = fakeProviderId('call_ev');
    const call = retellCall(callId, agentA, { call_type: 'web_call' });
    delete call['from_number'];
    delete call['to_number'];
    delete call['retell_llm_dynamic_variables'];
    const res = await postRetell(app, RETELL_EVENTS_URL, {
      raw: JSON.stringify({ event: 'call_started', call }),
      ts: TS,
    });
    expectNoContent(res);
    expect(await callsFor(tenantA, callId)).toHaveLength(1);
  });
});

describe('POST /api/voice/retell/events — rejections', () => {
  let app: FastifyInstance;

  beforeAll(() => {
    app = buildVoiceApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('every rejected signature gets the same 401 and writes nothing', async () => {
    const callId = fakeProviderId('call_rej');
    const raw = eventBody('call_started', callId, agentA);
    const changed = raw.replace(
      callId,
      `${callId.slice(0, -1)}${callId.endsWith('a') ? 'b' : 'a'}`,
    );
    const valid = retellSignature(raw, KEY_CURRENT, TS);
    const cases: ReadonlyArray<readonly [string, SignedPost]> = [
      ['no header', { raw, ts: TS, header: null }],
      ['an empty header', { raw, ts: TS, header: '' }],
      ['a header without timestamp', { raw, ts: TS, header: valid.replace(/^v=\d+,/, '') }],
      ['a malformed header', { raw, ts: TS, header: valid.replace(',', ';') }],
      ['a foreign key', { raw, ts: TS, key: KEY_FOREIGN }],
      ['an expired timestamp', { raw, ts: TS - 300_001 }],
      ['a timestamp too far ahead', { raw, ts: TS + 300_001 }],
      ['a body changed by one byte after signing', { raw: changed, signedRaw: raw, ts: TS }],
      ['a body with one byte more', { raw: `${raw} `, signedRaw: raw, ts: TS }],
      [
        'the signature of another timestamp',
        { raw, ts: TS, header: valid.replace(`v=${TS}`, `v=${TS - 1}`) },
      ],
      ['an unsigned body that is no JSON', { raw: '{kein json', ts: TS, header: null }],
    ];
    const prints = new Set<string>();
    for (const [label, post] of cases) {
      const res = await postRetell(app, RETELL_EVENTS_URL, post);
      expect(res.statusCode, label).toBe(401);
      expect(res.json(), label).toEqual({ error: 'unauthorized' });
      prints.add(fingerprint(res));
    }
    expect(prints.size).toBe(1);
    expect(await callsFor(tenantA, callId)).toEqual([]);
  });

  it('a signed body that is no JSON or has the wrong shape gets 400', async () => {
    for (const raw of [
      '{kein json',
      '[]',
      JSON.stringify({ event: 'call_started' }),
      JSON.stringify({
        event: 'call_started',
        call: { call_id: 'call mit leerzeichen', agent_id: agentA },
      }),
      eventBody('call_ended', fakeProviderId('call_rej'), agentA),
    ]) {
      const res = await postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS });
      expect(res.statusCode, raw.slice(0, 30)).toBe(400);
      expect(res.json()).toEqual({ error: 'bad_request' });
    }
  });

  it('an unknown and a revoked agent get the same 404 and write nothing', async () => {
    const unknownCall = fakeProviderId('call_rej');
    const revokedCall = fakeProviderId('call_rej');
    const unknown = await postRetell(app, RETELL_EVENTS_URL, {
      raw: eventBody('call_started', unknownCall, fakeProviderId('agent_unbekannt')),
      ts: TS,
    });
    const revoked = await postRetell(app, RETELL_EVENTS_URL, {
      raw: eventBody('call_started', revokedCall, revokedAgentA),
      ts: TS,
    });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({ error: 'not_found' });
    expect(fingerprint(revoked)).toBe(fingerprint(unknown));
    expect(await callsFor(tenantA, revokedCall)).toEqual([]);
  });

  it('the agent of B writing with a call id of A gets the generic 404 and changes nothing', async () => {
    const callId = fakeProviderId('call_rej');
    expectNoContent(
      await postRetell(app, RETELL_EVENTS_URL, {
        raw: eventBody('call_started', callId, agentA),
        ts: TS,
      }),
    );
    const res = await postRetell(app, RETELL_EVENTS_URL, {
      raw: endedBody(callId, agentB),
      ts: TS,
    });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not_found' });
    expect(await callsFor(tenantA, callId)).toEqual([
      expect.objectContaining({ ended_at: null, duration_seconds: null }),
    ]);
    expect(await callsFor(tenantB, callId)).toEqual([]);
  });

  it('accepts the long transcript of a long call, above the default body limit of the server', async () => {
    const callId = fakeProviderId('call_long');
    const raw = JSON.stringify({
      event: 'call_ended',
      call: retellCall(callId, agentA, {
        end_timestamp: END_MS,
        transcript: 'x'.repeat(1536 * 1024),
      }),
    });
    expectNoContent(await postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS }));
    expect(await callsFor(tenantA, callId)).toHaveLength(1);
  });

  it('a body above the size limit is refused before anything is read', async () => {
    const raw = JSON.stringify({
      event: 'call_ended',
      call: retellCall(fakeProviderId('call_rej'), agentA, {
        transcript: 'x'.repeat(3 * 1024 * 1024),
      }),
    });
    const res = await postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS });
    expect(res.statusCode).toBe(413);
  });
});

describe('POST /api/voice/retell/events — failures, limits and switches', () => {
  it('an unexpected error while writing gets 5xx, so that Retell tries again', async () => {
    const calls: string[] = [];
    const app = buildVoiceApp({
      voice: {
        retellApiKeys: RETELL_KEYS,
        retellSourceIps: RETELL_SOURCE_IPS,
        callLog: {
          recordStarted: async (_tenantId, event) => {
            calls.push(event.provider_call_id);
            throw new Error('Datenbank weg (erfunden)');
          },
          recordEnded: async () => {
            throw new Error('Datenbank weg (erfunden)');
          },
        },
      },
    });
    try {
      const callId = fakeProviderId('call_fail');
      const res = await postRetell(app, RETELL_EVENTS_URL, {
        raw: eventBody('call_started', callId, agentA),
        ts: TS,
      });
      expect(calls).toEqual([callId]);
      expect(res.statusCode).toBeGreaterThanOrEqual(500);
      expect(res.body).not.toContain('Datenbank weg');
    } finally {
      await app.close();
    }
  });

  it('throttles per source address before the signature is checked', async () => {
    const app = buildVoiceApp({ voiceIpThrottle: { limit: 2, windowMs: 60_000, maxKeys: 100 } });
    try {
      const raw = eventBody('call_started', fakeProviderId('call_thr'), agentA);
      const statuses: number[] = [];
      for (let i = 0; i < 3; i += 1) {
        const res = await postRetell(app, RETELL_EVENTS_URL, {
          raw,
          ts: TS,
          header: null,
          ip: '198.51.100.7',
        });
        statuses.push(res.statusCode);
      }
      expect(statuses).toEqual([401, 401, 429]);
      expectNoContent(
        await postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS, ip: '198.51.100.8' }),
      );
    } finally {
      await app.close();
    }
  });

  it('without API keys both inputs are switched off: 404', async () => {
    const app = buildApp({ deps: movableClock(T0).deps });
    try {
      const raw = eventBody('call_started', fakeProviderId('call_off'), agentA);
      for (const url of [RETELL_EVENTS_URL, RETELL_FUNCTIONS_URL]) {
        const res = await postRetell(app, url, { raw, ts: TS });
        expect(res.statusCode, url).toBe(404);
        expect(res.json()).toEqual({ error: 'not_found' });
      }
    } finally {
      await app.close();
    }
  });

  it('other JSON routes parse their bodies exactly as without the voice inputs', async () => {
    const withVoice = buildVoiceApp();
    const without = buildApp({ deps: movableClock(T0).deps });
    try {
      const request = {
        method: 'POST' as const,
        url: '/api/invitations/redeem',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ token: 'unecht-einladung', pin: '4711' }),
      };
      const a = await withVoice.inject(request);
      const b = await without.inject(request);
      expect(a.statusCode).not.toBe(400);
      expect(a.statusCode).not.toBe(415);
      expect([a.statusCode, a.body]).toEqual([b.statusCode, b.body]);
    } finally {
      await withVoice.close();
      await without.close();
    }
  });
});

describe('POST /api/voice/retell/events — no personal data in log, answer or voice_calls', () => {
  it('phone numbers and transcript in every field never reach the log, the answer or the table', async () => {
    const lines: string[] = [];
    const app = buildVoiceApp({ log: collectingLog(lines) });
    const callId = fakeProviderId('call_pii');
    const answers: string[] = [];
    try {
      const extra = {
        metadata: { phone: FAKE_PHONE, other: FAKE_PHONE_OTHER, note: TRANSCRIPT_MARKER },
        retell_llm_dynamic_variables: { user_number: FAKE_PHONE, note: TRANSCRIPT_MARKER },
        disconnection_reason: 'user_hangup',
      };
      const ended = { ...extra, end_timestamp: END_MS, duration_ms: 754_000 };
      for (const raw of [
        eventBody('call_started', callId, agentA, extra),
        eventBody('call_ended', callId, agentA, ended),
        eventBody('call_analyzed', callId, agentA, extra),
        eventBody('call_started', fakeProviderId('call_pii'), fakeProviderId('agent_x'), extra),
        eventBody('call_ended', callId, agentB, ended),
        eventBody('call_ended', callId, agentA, { ...extra, end_timestamp: 'kaputt' }),
      ]) {
        const ok = await postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS });
        const rejected = await postRetell(app, RETELL_EVENTS_URL, {
          raw,
          ts: TS,
          key: KEY_FOREIGN,
        });
        answers.push(ok.body, JSON.stringify(ok.headers), rejected.body);
      }
    } finally {
      await app.close();
    }
    const stored = await voiceCallsAsText(migrator, tenantA);
    expect(stored).toContain(callId);
    const log = lines
      .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.]+,?/, ''))
      .join('\n');
    expect(log).toContain(RETELL_EVENTS_URL);
    for (const haystack of [log, answers.join('\n'), stored]) {
      expect(haystack).not.toContain(TRANSCRIPT_MARKER);
      for (const spelling of [...phoneSpellings(FAKE_PHONE), ...phoneSpellings(FAKE_PHONE_OTHER)]) {
        expect(haystack).not.toContain(spelling);
      }
      expect(haystack).not.toContain(KEY_CURRENT);
    }
  });
});

describe('POST /api/voice/retell/events — the per-source limit', () => {
  it('stops a source before its body is read: an oversized body gets 429, not 413', async () => {
    const app = buildVoiceApp({ voiceIpThrottle: { limit: 1, windowMs: 60_000, maxKeys: 100 } });
    try {
      const ip = '198.51.100.9';
      const small = eventBody('call_started', fakeProviderId('call_src'), agentA);
      expectNoContent(await postRetell(app, RETELL_EVENTS_URL, { raw: small, ts: TS, ip }));
      const huge = JSON.stringify({ event: 'call_ended', pad: 'x'.repeat(3 * 1024 * 1024) });
      const res = await postRetell(app, RETELL_EVENTS_URL, { raw: huge, ts: TS, ip });
      expect(res.statusCode).toBe(429);
    } finally {
      await app.close();
    }
  });

  it('a restaurant at its own limit does not lock out another one from the same source', async () => {
    const app = buildVoiceApp({
      voiceTenantThrottle: {
        limit: 100,
        tenantLimit: 3,
        windowMs: 60_000,
        maxKeys: 100,
        globalLimit: 1_000,
      },
    });
    try {
      for (let i = 0; i < 6; i += 1) {
        const raw = JSON.stringify({
          name: 'get_opening_state',
          args: {},
          call: retellCall(fakeProviderId('call_loop'), agentA),
        });
        await postRetell(app, RETELL_FUNCTIONS_URL, { raw, ts: TS });
      }
      const callId = fakeProviderId('call_other');
      expectNoContent(
        await postRetell(app, RETELL_EVENTS_URL, { raw: endedBody(callId, agentB), ts: TS }),
      );
      expect(await callsFor(tenantB, callId)).toHaveLength(1);
    } finally {
      await app.close();
    }
  });
});

describe('POST /api/voice/retell/events — traces of rejections in the log and the report path', () => {
  it('warns once per kind and window, reports every one, with ids and codes only', async () => {
    const lines: string[] = [];
    const reports: ErrorReport[] = [];
    const app = buildVoiceApp({
      log: { ...collectingLog(lines), level: 'debug' },
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
    });
    const unusable = [fakeProviderId('call_trace'), fakeProviderId('call_trace')];
    const foreignCall = fakeProviderId('call_trace');
    try {
      const post = (raw: string, extra: Partial<SignedPost> = {}) =>
        postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS, ...extra });
      await post(eventBody('call_started', fakeProviderId('call_trace'), agentA), {
        key: KEY_FOREIGN,
      });
      await post(eventBody('call_started', fakeProviderId('call_trace'), agentA), {
        header: null,
      });
      await post('{kein json');
      await post(
        JSON.stringify({
          event: 'call_ended',
          call: retellCall(fakeProviderId('call_trace'), agentA, {
            transcript: 'x'.repeat(3 * 1024 * 1024),
          }),
        }),
      );
      for (const callId of unusable) await post(eventBody('call_ended', callId, agentA));
      for (let i = 0; i < 2; i += 1) {
        await post(
          eventBody('call_started', fakeProviderId('call_trace'), fakeProviderId('agent_x')),
        );
      }
      await post(eventBody('call_started', foreignCall, agentA));
      await post(endedBody(foreignCall, agentB));
      await post(endedBody(foreignCall, agentB));
      await post(eventBody('call_analyzed', fakeProviderId('call_trace'), agentA));
      await post(eventBody('call_paused', fakeProviderId('call_trace'), agentA));
      await post(eventBody('call_paused', fakeProviderId('call_trace'), agentA));
    } finally {
      await app.close();
    }
    const entries = logEntries(lines);
    const named = (event: string) => entries.filter((entry) => entry['event'] === event);
    expect(named('voice.signature_rejected')).toHaveLength(1);
    expect(named('voice.malformed_rejected')).toHaveLength(1);
    expect(named('voice.too_large')).toEqual([
      expect.objectContaining({ route: RETELL_EVENTS_URL, status: 413 }),
    ]);
    // Signiert und damit begrenzt: jedes verlorene Ende eine eigene Zeile.
    expect(named('voice.call_event_unusable')).toEqual(
      unusable.map((callId) => expect.objectContaining({ call_id: callId, reason: 'missing_end' })),
    );
    expect(named('voice.agent_unknown')).toHaveLength(1);
    expect(named('voice.call_foreign')).toEqual([
      expect.objectContaining({ call_id: foreignCall, tenant_id: tenantB }),
    ]);
    expect(named('voice.event_ignored')).toEqual([
      expect.objectContaining({ level: 20, event_name: 'call_analyzed' }),
    ]);
    expect(named('voice.event_unknown')).toEqual([
      expect.objectContaining({ level: 40, event_name: 'call_paused' }),
    ]);

    const kinds = reports.map((report) => report.kind);
    const count = (kind: string) => kinds.filter((k) => k === kind).length;
    // Je Art eine Meldung je Fenster: Ein fremder Absender flutet den Meldeweg nicht.
    expect(count('server.voice_signature_rejected')).toBe(1);
    expect(count('server.voice_agent_unknown')).toBe(1);
    expect(reports.filter((r) => r.kind === 'server.voice_call_event_unusable')).toEqual([
      expect.objectContaining({ error_type: 'missing_end', route: RETELL_EVENTS_URL }),
    ]);

    const log = lines
      .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.]+,?/, ''))
      .join('\n');
    for (const haystack of [log, JSON.stringify(reports)]) {
      expect(haystack).not.toContain(TRANSCRIPT_MARKER);
      expect(haystack).not.toContain('xxxxxxxx');
      for (const spelling of [...phoneSpellings(FAKE_PHONE), ...phoneSpellings(FAKE_PHONE_OTHER)]) {
        expect(haystack).not.toContain(spelling);
      }
      expect(haystack).not.toContain(KEY_CURRENT);
      expect(haystack).not.toContain(KEY_FOREIGN);
    }
  });
});

describe('POST /api/voice/retell/events — Retell sends for all its customers from the same addresses', () => {
  it('invalid signatures from an address of Retell never lock out the valid ones', async () => {
    const app = buildVoiceApp();
    try {
      const ip = '198.51.100.40';
      const raw = eventBody('call_started', fakeProviderId('call_shared'), agentA);
      expectNoContent(await postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS, ip }));
      for (let i = 0; i < 30; i += 1) {
        const res = await postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS, key: KEY_FOREIGN, ip });
        expect(res.statusCode).toBe(401);
      }
      const later = eventBody('call_started', fakeProviderId('call_shared'), agentA);
      expectNoContent(await postRetell(app, RETELL_EVENTS_URL, { raw: later, ts: TS, ip }));
    } finally {
      await app.close();
    }
  });

  describe('only the sources in FLOVU_RETELL_SOURCE_IPS', () => {
    const RETELL_IP = '198.51.100.50';
    const listed = () =>
      buildVoiceApp({
        voice: { retellApiKeys: RETELL_KEYS, retellSourceIps: ['198.51.100.48/29'] },
      });

    it('another source gets 403 on both inputs before its body is read', async () => {
      const app = listed();
      try {
        const huge = JSON.stringify({ pad: 'x'.repeat(3 * 1024 * 1024) });
        for (const url of [RETELL_EVENTS_URL, RETELL_FUNCTIONS_URL]) {
          const res = await postRetell(app, url, { raw: huge, ts: TS, ip: '198.51.100.60' });
          expect(res.statusCode, url).toBe(403);
          expect(res.json()).toEqual({ error: 'forbidden' });
        }
        const valid = eventBody('call_started', fakeProviderId('call_listed'), agentA);
        expect(
          (await postRetell(app, RETELL_EVENTS_URL, { raw: valid, ts: TS, ip: '198.51.100.60' }))
            .statusCode,
        ).toBe(403);
      } finally {
        await app.close();
      }
    });

    it('an address written as IPv4 inside IPv6, in either case, counts as listed', async () => {
      const app = listed();
      try {
        for (const ip of ['::ffff:198.51.100.50', '::FFFF:198.51.100.51']) {
          const raw = eventBody('call_started', fakeProviderId('call_mapped'), agentA);
          expectNoContent(await postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS, ip }));
        }
      } finally {
        await app.close();
      }
    });

    it('a foreign source goes to the report path once per window, with the suppressed in the log line', async () => {
      const lines: string[] = [];
      const reports: ErrorReport[] = [];
      const app = buildVoiceApp({
        voice: { retellApiKeys: RETELL_KEYS, retellSourceIps: ['198.51.100.48/29'] },
        log: collectingLog(lines),
        errorReporter: () => ({ report: (report) => void reports.push(report) }),
      });
      try {
        for (let i = 0; i < 3; i += 1) {
          await postRetell(app, RETELL_EVENTS_URL, { raw: '{}', ts: TS, ip: '203.0.113.9' });
        }
      } finally {
        await app.close();
      }
      expect(reports.filter((r) => r.kind === 'server.voice_source_foreign')).toEqual([
        expect.objectContaining({ route: RETELL_EVENTS_URL, error_type: 'foreign_source' }),
      ]);
      expect(logEntries(lines).filter((e) => e['event'] === 'voice.source_foreign')).toEqual([
        expect.objectContaining({ suppressed: 0 }),
      ]);
      expect(lines.join('\n')).not.toContain('203.0.113.9');
    });

    it('a listed source with invalid signatures gets 401 and is never locked', async () => {
      const app = listed();
      try {
        const raw = eventBody('call_started', fakeProviderId('call_listed'), agentA);
        for (let i = 0; i < 30; i += 1) {
          const res = await postRetell(app, RETELL_EVENTS_URL, {
            raw,
            ts: TS,
            key: KEY_FOREIGN,
            ip: RETELL_IP,
          });
          expect(res.statusCode).toBe(401);
        }
        expectNoContent(await postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS, ip: RETELL_IP }));
      } finally {
        await app.close();
      }
    });
  });
});

describe('POST /api/voice/retell/events — the report path counts what it holds back', () => {
  it('reports a rejected signature once per window and names the suppressed ones in the next line', async () => {
    const clock = movableClock(T0);
    const lines: string[] = [];
    const reports: ErrorReport[] = [];
    const app = buildVoiceApp({
      deps: clock.deps,
      log: collectingLog(lines),
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
    });
    try {
      const raw = eventBody('call_started', fakeProviderId('call_count'), agentA);
      for (let i = 0; i < 4; i += 1) {
        await postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS, key: KEY_FOREIGN });
      }
      clock.advance(60_000);
      await postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS + 60_000, key: KEY_FOREIGN });
    } finally {
      await app.close();
    }
    expect(reports.filter((r) => r.kind === 'server.voice_signature_rejected')).toHaveLength(2);
    expect(logEntries(lines).filter((e) => e['event'] === 'voice.signature_rejected')).toEqual([
      expect.objectContaining({ suppressed: 0 }),
      expect.objectContaining({ suppressed: 3 }),
    ]);
  });
});

// Alles, was Retell nach dem Gespraech mitschickt und was nie durchkommen darf: Transkript mit Werkzeug-Ergebnissen,
// Variablen, Kosten, Auswertung und Nummern, jedes Feld mit Marker oder erfundener Nummer.
function fullEndExtra(reason: unknown): Record<string, unknown> {
  return {
    end_timestamp: END_MS,
    duration_ms: 754_000,
    disconnection_reason: reason,
    transcript_object: [{ role: 'user', content: `${TRANSCRIPT_MARKER} ${FAKE_PHONE}`, words: [] }],
    transcript_with_tool_calls: [
      {
        role: 'tool_call_invocation',
        tool_call_id: 'tool_unecht_ende',
        name: 'quote_order',
        arguments: JSON.stringify({ phone: FAKE_PHONE, note: TRANSCRIPT_MARKER }),
      },
      {
        role: 'tool_call_result',
        tool_call_id: 'tool_unecht_ende',
        content: JSON.stringify({ note: TRANSCRIPT_MARKER, phone: FAKE_PHONE_OTHER }),
      },
    ],
    retell_llm_dynamic_variables: { user_number: FAKE_PHONE, note: TRANSCRIPT_MARKER },
    collected_dynamic_variables: { last_node_name: TRANSCRIPT_MARKER, phone: FAKE_PHONE_OTHER },
    metadata: { marker: TRANSCRIPT_MARKER, phone: FAKE_PHONE },
    call_cost: {
      product_costs: [{ product: TRANSCRIPT_MARKER, unit_price: 1, cost: 70 }],
      total_duration_seconds: 754,
      total_duration_unit_price: 1,
      combined_cost: 70,
    },
    call_analysis: { call_summary: `${TRANSCRIPT_MARKER} ${FAKE_PHONE}` },
  };
}

describe('POST /api/voice/retell/events — why the call ended', () => {
  function reportingApp(): {
    readonly app: FastifyInstance;
    readonly reports: ErrorReport[];
    readonly lines: string[];
  } {
    const reports: ErrorReport[] = [];
    const lines: string[] = [];
    const app = buildVoiceApp({
      log: collectingLog(lines),
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
    });
    return { app, reports, lines };
  }

  const VOICE_END_KINDS = ['server.voice_max_duration', 'server.voice_provider_error'];

  it('a full end body leaves nothing foreign in the table, the log, the answer or the reports', async () => {
    const { app, reports, lines } = reportingApp();
    const answers: string[] = [];
    const callIds: string[] = [];
    try {
      for (const reason of ['user_hangup', 'max_duration_reached', 'error_asr', 'erfunden']) {
        const callId = fakeProviderId('call_full_end');
        callIds.push(callId);
        const raw = eventBody('call_ended', callId, agentA, fullEndExtra(reason));
        const res = await postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS });
        expectNoContent(res);
        answers.push(res.body, JSON.stringify(res.headers));
      }
    } finally {
      await app.close();
    }
    const stored = await voiceCallsAsText(migrator, tenantA);
    for (const callId of callIds) expect(stored).toContain(callId);
    const ends = logEntries(lines).filter((entry) => entry['event'] === 'voice.call_ended');
    expect(ends.map((entry) => entry['end_code'])).toEqual([
      'caller_hangup',
      'max_duration',
      'speech_recognition',
      'unknown',
    ]);
    expect(reports.filter((r) => VOICE_END_KINDS.includes(r.kind))).toHaveLength(2);
    const log = lines.join('\n');
    for (const haystack of [log, answers.join('\n'), stored, JSON.stringify(reports)]) {
      expect(haystack).not.toContain(TRANSCRIPT_MARKER);
      expect(haystack).not.toContain('tool_unecht_ende');
      for (const spelling of [...phoneSpellings(FAKE_PHONE), ...phoneSpellings(FAKE_PHONE_OTHER)]) {
        expect(haystack).not.toContain(spelling);
      }
    }
  });

  it('logs an end reason it does not know, that is no error, as a warning without a report', async () => {
    // Ein neuer Grund von Retell soll auffallen; ein Fehler-Grund (`error_`) geht ohnehin an den Meldeweg.
    const { app, reports, lines } = reportingApp();
    try {
      for (const reason of ['user_hangup', 'erfunden_neu']) {
        const raw = eventBody(
          'call_ended',
          fakeProviderId('call_end_level'),
          agentA,
          fullEndExtra(reason),
        );
        expectNoContent(await postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS }));
      }
    } finally {
      await app.close();
    }
    const ends = logEntries(lines).filter((entry) => entry['event'] === 'voice.call_ended');
    expect(ends.map((entry) => [entry['end_code'], entry['level']])).toEqual([
      ['caller_hangup', 30],
      ['unknown', 40],
    ]);
    expect(reports.filter((r) => VOICE_END_KINDS.includes(r.kind))).toEqual([]);
  });

  it('reports a call at its maximum duration once, the second end of the same call reports nothing', async () => {
    const { app, reports } = reportingApp();
    const callId = fakeProviderId('call_max');
    try {
      const raw = eventBody('call_ended', callId, agentA, fullEndExtra('max_duration_reached'));
      expectNoContent(await postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS }));
      expectNoContent(await postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS }));
    } finally {
      await app.close();
    }
    expect(reports.filter((r) => VOICE_END_KINDS.includes(r.kind))).toEqual([
      expect.objectContaining({
        kind: 'server.voice_max_duration',
        error_type: 'max_duration',
        tenant_id: tenantA,
        route: RETELL_EVENTS_URL,
      }),
    ]);
    expect(await callsFor(tenantA, callId)).toEqual([
      expect.objectContaining({ duration_seconds: 754 }),
    ]);
  });

  it('reports an error of the provider with its fixed code, a hangup reports nothing', async () => {
    const { app, reports } = reportingApp();
    try {
      for (const reason of ['error_llm_websocket_lost_connection', 'user_hangup', 'agent_hangup']) {
        const raw = eventBody(
          'call_ended',
          fakeProviderId('call_err'),
          agentA,
          fullEndExtra(reason),
        );
        expectNoContent(await postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS }));
      }
    } finally {
      await app.close();
    }
    expect(reports.filter((r) => VOICE_END_KINDS.includes(r.kind))).toEqual([
      expect.objectContaining({
        kind: 'server.voice_provider_error',
        error_type: 'llm_connection',
        tenant_id: tenantA,
      }),
    ]);
  });

  it('the report carries the restaurant of the agent', async () => {
    const { app, reports } = reportingApp();
    try {
      for (const agent of [agentB, agentA]) {
        const raw = eventBody(
          'call_ended',
          fakeProviderId('call_two'),
          agent,
          fullEndExtra('max_duration_reached'),
        );
        expectNoContent(await postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS }));
      }
    } finally {
      await app.close();
    }
    expect(
      reports.filter((r) => r.kind === 'server.voice_max_duration').map((r) => r.tenant_id),
    ).toEqual([tenantB, tenantA]);
  });
});
