import { describe, expect, it, vi } from 'vitest';
import { clientRouteOf } from '../error-report/client-error-report';
import { createOwnerRetentionApi } from './owner-retention';

// Löschfristen des Inhabers an der Grenze: nie ein Wurf, jede Antwort gegen das Schema geprüft, Ausgang typisiert.

const SETTINGS = { customer_entry_months: 24, order_customer_data_months: 12 };

function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers })),
  );
}

function sent(fetchImpl: ReturnType<typeof reply>) {
  const [url, init] = fetchImpl.mock.calls[0] ?? [];
  return { url, init, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined };
}

describe('owner retention read', () => {
  it('reads both periods with a same-origin GET', async () => {
    const fetchImpl = reply(200, SETTINGS);
    expect(await createOwnerRetentionApi(fetchImpl, 1000).read()).toEqual({
      status: 'ok',
      settings: SETTINGS,
    });
    const { url, init } = sent(fetchImpl);
    expect(url).toBe('/api/owner/retention');
    expect(init?.method).toBe('GET');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.redirect).toBe('error');
  });

  it('types every other answer and never throws', async () => {
    const cases: [ReturnType<typeof reply>, unknown][] = [
      [reply(401, { error: 'unauthorized' }), { status: 'session_expired' }],
      [reply(500, { error: 'internal' }), { status: 'failed' }],
      [
        reply(200, { customer_entry_months: 30, order_customer_data_months: 12 }),
        { status: 'failed' },
      ],
      [vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline'))), { status: 'failed' }],
    ];
    for (const [fetchImpl, expected] of cases) {
      expect(await createOwnerRetentionApi(fetchImpl, 1000).read()).toEqual(expected);
    }
  });
});

describe('owner retention save', () => {
  it('sends both periods with PUT and reports whether something changed', async () => {
    const fetchImpl = reply(200, { ok: true, changed: true });
    expect(await createOwnerRetentionApi(fetchImpl, 1000).save(SETTINGS)).toEqual({
      status: 'ok',
      changed: true,
    });
    const { url, init, body } = sent(fetchImpl);
    expect(url).toBe('/api/owner/retention');
    expect(init?.method).toBe('PUT');
    expect(body).toEqual(SETTINGS);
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
      expect(await createOwnerRetentionApi(fetchImpl, 1000).save(SETTINGS)).toEqual(expected);
    }
  });

  it('reports the path under its own pattern, not as unmatched', () => {
    expect(clientRouteOf('/api/owner/retention')).toBe('/api/owner/retention');
  });
});
