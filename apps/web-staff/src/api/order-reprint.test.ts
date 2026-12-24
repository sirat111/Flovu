import { describe, expect, it, vi } from 'vitest';
import type { RequestReprintBody } from '@fluvo/schemas';
import { createOrderReprintApi } from './order-reprint';

// Grenze der App zu `POST /orders/:id/reprint` (FA-06 4d). Nie ein Wurf, je Antwort ein typisiertes Ergebnis. Sicher
// ist nur 200 mit der Erfolgs-Form und eine fachliche Ablehnung (409) in der Form des Servers; alles, was die App nicht
// sicher versteht (Netz, Zeitlimit, 5xx, fremde Form), ist `unclear`. In der Adresse steht nur die Bestell-ID.

const ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000861';
const BODY: RequestReprintBody = {
  copy_label: 'station',
  idempotency_key: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
};

function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers })),
  );
}

// Antwortet nie; nur das Zeitlimit des Clients beendet die Anfrage.
function hanging() {
  return vi.fn<typeof fetch>(
    (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        );
      }),
  );
}

function apiWith(fetchImpl: typeof fetch, timeoutMs = 1000) {
  return createOrderReprintApi(fetchImpl, timeoutMs);
}

describe('requestReprint', () => {
  it('posts copy and key to the id, same-origin, follows no redirect', async () => {
    const fetchImpl = reply(200, { ok: true, requested: true });

    expect(await apiWith(fetchImpl).requestReprint(ID, BODY)).toEqual({ status: 'requested' });

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/orders/${ID}/reprint`);
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.redirect).toBe('error');
    expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual(BODY);
  });

  it('puts only the encoded id into the path', async () => {
    const fetchImpl = reply(200, { ok: true, requested: true });

    await apiWith(fetchImpl).requestReprint('a/b', BODY);

    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/orders/a%2Fb/reprint');
  });

  it.each([
    ['no_printer'],
    ['reprint_copy_busy'],
    ['order_cancelled'],
    ['not_acknowledged'],
    ['copy_not_for_order_type'],
    ['replay_mismatch'],
    ['idempotency_key_reused'],
  ] as const)('maps 409 %s to a sure refusal with its code', async (error) => {
    expect(await apiWith(reply(409, { ok: false, error })).requestReprint(ID, BODY)).toEqual({
      status: 'refused',
      error,
    });
  });

  it('maps 409 request_in_progress to a repeatable answer with its wait', async () => {
    expect(
      await apiWith(
        reply(409, { ok: false, error: 'request_in_progress' }, { 'retry-after': '1' }),
      ).requestReprint(ID, BODY),
    ).toEqual({ status: 'in_progress', retryAfterSeconds: 1 });
  });

  it('maps 404, 429 with its wait, 401, 400 and 403', async () => {
    expect(await apiWith(reply(404, { error: 'not_found' })).requestReprint(ID, BODY)).toEqual({
      status: 'not_found',
    });
    expect(
      await apiWith(reply(429, { error: 'x' }, { 'retry-after': '7' })).requestReprint(ID, BODY),
    ).toEqual({ status: 'rate_limited', retryAfterSeconds: 7 });
    expect(await apiWith(reply(401, { error: 'x' })).requestReprint(ID, BODY)).toEqual({
      status: 'session_expired',
    });
    expect(await apiWith(reply(400, { error: 'invalid_input' })).requestReprint(ID, BODY)).toEqual({
      status: 'rejected',
    });
    expect(
      await apiWith(reply(403, { error: 'forbidden_origin' })).requestReprint(ID, BODY),
    ).toEqual({ status: 'rejected' });
  });

  it('reads a 200 with a field this version does not know as requested', async () => {
    const body = { ok: true, requested: true, printed: true };
    expect(await apiWith(reply(200, body)).requestReprint(ID, BODY)).toEqual({
      status: 'requested',
    });
  });

  it.each([
    ['a 200 of another form', 200, { ok: true, changed: true }],
    ['a 200 that says no', 200, { ok: false, error: 'no_printer' }],
    ['a 409 of another form', 409, { ok: false, error: 'something_else' }],
    ['a 409 without json', 409, 'kaputt'],
    ['a 500', 500, { error: 'x' }],
    ['a 503', 503, { error: 'x' }],
  ])('treats %s as unclear from the server', async (_name, status, body) => {
    expect(await apiWith(reply(status, body)).requestReprint(ID, BODY)).toEqual({
      status: 'unclear',
      cause: 'server',
    });
  });

  it('treats a network failure as unclear for lack of connection', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));

    expect(await apiWith(fetchImpl).requestReprint(ID, BODY)).toEqual({
      status: 'unclear',
      cause: 'connection',
    });
  });

  it('treats its own timeout as unclear for lack of connection', async () => {
    expect(await apiWith(hanging(), 5).requestReprint(ID, BODY)).toEqual({
      status: 'unclear',
      cause: 'connection',
    });
  });
});
