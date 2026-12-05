import { describe, expect, it, vi } from 'vitest';
import type { RequestChangedBonBody } from '@fluvo/schemas';
import { createOrderChangedBonApi } from './order-changed-bon';

// Grenze der App zu `POST /orders/:id/changed-bon` (FA-06 4e). Nie ein Wurf, je Antwort ein typisiertes Ergebnis.
// Sicher sind nur 200 mit der Erfolgs-Form und eine fachliche Ablehnung (409) in der Form des Servers; alles andere ist
// `unclear`. In der Adresse steht nur die Bestell-ID.

const ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000871';
const BODY: RequestChangedBonBody = {
  revision: 2,
  idempotency_key: '7c9e6679-7425-40de-944b-e07fc1f90ae8',
};

function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers })),
  );
}

function apiWith(fetchImpl: typeof fetch, timeoutMs = 1000) {
  return createOrderChangedBonApi(fetchImpl, timeoutMs);
}

describe('requestChangedBon', () => {
  it('posts revision and key to the id, same-origin, follows no redirect', async () => {
    const fetchImpl = reply(200, { ok: true, requested: true });

    expect(await apiWith(fetchImpl).requestChangedBon(ID, BODY)).toEqual({ status: 'requested' });

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/orders/${ID}/changed-bon`);
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.redirect).toBe('error');
    expect(JSON.parse(String(init?.body))).toEqual(BODY);
  });

  it('passes on that the server requested the driver copy alone', async () => {
    expect(
      await apiWith(
        reply(200, { ok: true, requested: true, only_copy: 'fahrer_kunde' }),
      ).requestChangedBon(ID, BODY),
    ).toEqual({ status: 'requested', onlyCopy: 'fahrer_kunde' });
  });

  it.each([
    'no_printer',
    'changed_bon_copy_busy',
    'bon_waiting',
    'nothing_printed',
    'order_cancelled',
    'not_acknowledged',
    'revision_changed',
    'replay_mismatch',
    'idempotency_key_reused',
  ] as const)('maps 409 %s to a sure refusal with its code', async (error) => {
    expect(await apiWith(reply(409, { ok: false, error })).requestChangedBon(ID, BODY)).toEqual({
      status: 'refused',
      error,
    });
  });

  it('maps 409 request_in_progress, 404, 429, 401, 400 and 403', async () => {
    expect(
      await apiWith(
        reply(409, { ok: false, error: 'request_in_progress' }, { 'retry-after': '1' }),
      ).requestChangedBon(ID, BODY),
    ).toEqual({ status: 'in_progress', retryAfterSeconds: 1 });
    expect(await apiWith(reply(404, { error: 'not_found' })).requestChangedBon(ID, BODY)).toEqual({
      status: 'not_found',
    });
    expect(
      await apiWith(reply(429, { error: 'x' }, { 'retry-after': '7' })).requestChangedBon(ID, BODY),
    ).toEqual({ status: 'rate_limited', retryAfterSeconds: 7 });
    expect(await apiWith(reply(401, { error: 'x' })).requestChangedBon(ID, BODY)).toEqual({
      status: 'session_expired',
    });
    expect(await apiWith(reply(400, { error: 'x' })).requestChangedBon(ID, BODY)).toEqual({
      status: 'rejected',
    });
    expect(await apiWith(reply(403, { error: 'x' })).requestChangedBon(ID, BODY)).toEqual({
      status: 'rejected',
    });
  });

  it.each([
    ['a 200 of another form', 200, { ok: true, changed: true }],
    ['a 409 of another form', 409, { ok: false, error: 'something_else' }],
    ['a 500', 500, { error: 'x' }],
  ])('treats %s as unclear from the server', async (_name, status, body) => {
    expect(await apiWith(reply(status, body)).requestChangedBon(ID, BODY)).toEqual({
      status: 'unclear',
      cause: 'server',
    });
  });

  it('treats a network failure as unclear for lack of connection', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));

    expect(await apiWith(fetchImpl).requestChangedBon(ID, BODY)).toEqual({
      status: 'unclear',
      cause: 'connection',
    });
  });
});
