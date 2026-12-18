import { describe, expect, it, vi } from 'vitest';
import { createAiIntakeApi } from './ai-intake';

// Schalter der KI-Annahme an der Grenze (FA-13): nie ein Wurf, jede Antwort gegen das Schema geprüft, Ausgang
// typisiert. Ein Umschalten ohne sichere Antwort ist `unclear`, nie ein Erfolg.

const ACTIVE = {
  decision: 'active',
  switched_on: true,
  opening: { outcome: 'open', next_step: 'proceed', open_until: '22:00' },
};

function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers })),
  );
}

function sent(fetchImpl: ReturnType<typeof reply>) {
  const [url, init] = fetchImpl.mock.calls[0] ?? [];
  return { url, init, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined };
}

const SERVER_TIME = '2026-12-17T10:03:00.000Z';

describe('ai intake read', () => {
  it('reads the state and the server time of the answer with a same-origin GET', async () => {
    const fetchImpl = reply(200, { state: ACTIVE, server_time: SERVER_TIME });
    expect(await createAiIntakeApi(fetchImpl, 1000).read()).toEqual({
      status: 'ok',
      state: ACTIVE,
      serverTime: new Date(SERVER_TIME),
    });
    const { url, init } = sent(fetchImpl);
    expect(url).toBe('/api/ai-intake');
    expect(init?.method).toBe('GET');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.redirect).toBe('error');
  });

  it('types every other answer and never throws', async () => {
    const cases: [ReturnType<typeof reply>, unknown][] = [
      [reply(401, { error: 'unauthorized' }), { status: 'session_expired' }],
      [reply(403, { error: 'forbidden' }), { status: 'failed' }],
      [reply(500, { error: 'internal' }), { status: 'failed' }],
      // Entscheidung passt nicht zu Schalter und Öffnung: kein gültiger Zustand.
      [
        reply(200, { state: { ...ACTIVE, decision: 'switched_off' }, server_time: SERVER_TIME }),
        { status: 'failed' },
      ],
      // Ohne Uhrzeit des Servers lässt sich der Stand nicht einordnen.
      [reply(200, { state: ACTIVE }), { status: 'failed' }],
      [reply(200, ACTIVE), { status: 'failed' }],
      [vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline'))), { status: 'failed' }],
    ];
    for (const [fetchImpl, expected] of cases) {
      expect(await createAiIntakeApi(fetchImpl, 1000).read()).toEqual(expected);
    }
  });
});

describe('ai intake switch', () => {
  it('sends only the switch with PUT and reports whether something changed', async () => {
    const fetchImpl = reply(200, { ok: true, changed: true });
    expect(await createAiIntakeApi(fetchImpl, 1000).set(false)).toEqual({
      status: 'ok',
      changed: true,
    });
    const { url, init, body } = sent(fetchImpl);
    expect(url).toBe('/api/ai-intake');
    expect(init?.method).toBe('PUT');
    expect(init?.credentials).toBe('same-origin');
    expect(body).toEqual({ enabled: false });
  });

  it('types refusals; an unclear outcome is unclear, never a success', async () => {
    const cases: [ReturnType<typeof reply>, unknown][] = [
      [reply(400, { error: 'invalid_input', issues: [] }), { status: 'invalid' }],
      [reply(401, { error: 'unauthorized' }), { status: 'session_expired' }],
      [reply(403, { error: 'forbidden' }), { status: 'forbidden' }],
      [
        reply(429, { error: 'too_many_requests' }, { 'retry-after': '9' }),
        { status: 'rate_limited', retryAfterSeconds: 9 },
      ],
      [reply(500, { error: 'internal' }), { status: 'unclear' }],
      [reply(200, { ok: true }), { status: 'unclear' }],
      [vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline'))), { status: 'unclear' }],
    ];
    for (const [fetchImpl, expected] of cases) {
      expect(await createAiIntakeApi(fetchImpl, 1000).set(true)).toEqual(expected);
    }
  });
});
