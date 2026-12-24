import { describe, expect, it, vi } from 'vitest';
import type { ReprintDecisionBody } from '@fluvo/schemas';
import { createOrderChangedBonApi } from './order-changed-bon';

// Grenze der App zu `POST /orders/:id/reprint-decision` (ADR 0022 Punkt 9). Nie ein Wurf, je Antwort ein typisiertes
// Ergebnis. Sicher sind nur 200 mit der Erfolgs-Form und eine fachliche Ablehnung (409) in der Form des Servers; alles
// andere ist `unclear`. Der Body trägt Wahl, Schlüssel und den gesehenen Hinweis, in der Adresse steht nur die
// Bestell-ID.

const ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000872';
const BODY: ReprintDecisionBody = {
  decision: 'printed',
  idempotency_key: '7c9e6679-7425-40de-944b-e07fc1f90ae9',
  notice_seq: 12,
};

function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers })),
  );
}

function apiWith(fetchImpl: typeof fetch, timeoutMs = 1000) {
  return createOrderChangedBonApi(fetchImpl, timeoutMs);
}

describe('recordReprintDecision', () => {
  it('posts decision and key to the id, same-origin, follows no redirect', async () => {
    const fetchImpl = reply(200, { ok: true });

    expect(await apiWith(fetchImpl).recordReprintDecision(ID, BODY)).toEqual({
      status: 'recorded',
    });

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/orders/${ID}/reprint-decision`);
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.redirect).toBe('error');
    expect(JSON.parse(String(init?.body))).toEqual(BODY);
  });

  it('passes on the copies the server requested for „Drucken“', async () => {
    expect(
      await apiWith(reply(200, { ok: true, copies: 'driver_only' })).recordReprintDecision(
        ID,
        BODY,
      ),
    ).toEqual({ status: 'recorded', copies: 'driver_only' });
  });

  it.each([
    'nothing_to_decide',
    'no_printer',
    'changed_bon_copy_busy',
    'nothing_printed',
    'order_cancelled',
    'replay_mismatch',
    'idempotency_key_reused',
  ] as const)('maps 409 %s to a sure refusal with its code', async (error) => {
    expect(await apiWith(reply(409, { ok: false, error })).recordReprintDecision(ID, BODY)).toEqual(
      { status: 'refused', error },
    );
  });

  it('maps 409 notice_changed to the new notice the server sends', async () => {
    const notice = {
      reason: 'amount_and_address',
      copies: 'both',
      from_total_cents: 2450,
      to_total_cents: 3961,
      notice_seq: 14,
    } as const;

    expect(
      await apiWith(
        reply(409, { ok: false, error: 'notice_changed', reprint_notice: notice }),
      ).recordReprintDecision(ID, BODY),
    ).toEqual({ status: 'notice_changed', notice });
  });

  it('a notice_changed without the new notice is unclear', async () => {
    expect(
      await apiWith(reply(409, { ok: false, error: 'notice_changed' })).recordReprintDecision(
        ID,
        BODY,
      ),
    ).toEqual({ status: 'unclear', cause: 'server' });
  });

  it('maps 409 request_in_progress, 404, 429, 401, 400 and 403', async () => {
    const decide = (fetchImpl: typeof fetch) => apiWith(fetchImpl).recordReprintDecision(ID, BODY);
    expect(
      await decide(reply(409, { ok: false, error: 'request_in_progress' }, { 'retry-after': '1' })),
    ).toEqual({ status: 'in_progress', retryAfterSeconds: 1 });
    expect(await decide(reply(404, { error: 'not_found' }))).toEqual({ status: 'not_found' });
    expect(await decide(reply(429, { error: 'x' }, { 'retry-after': '7' }))).toEqual({
      status: 'rate_limited',
      retryAfterSeconds: 7,
    });
    expect(await decide(reply(401, { error: 'x' }))).toEqual({ status: 'session_expired' });
    expect(await decide(reply(400, { error: 'x' }))).toEqual({ status: 'rejected' });
    expect(await decide(reply(403, { error: 'x' }))).toEqual({ status: 'rejected' });
  });

  it.each([
    ['a 200 of another form', 200, { requested: true }],
    ['a 409 of another form', 409, { ok: false, error: 'something_else' }],
    ['a 500', 500, { error: 'x' }],
  ])('treats %s as unclear from the server', async (_name, status, body) => {
    expect(await apiWith(reply(status, body)).recordReprintDecision(ID, BODY)).toEqual({
      status: 'unclear',
      cause: 'server',
    });
  });

  it('reads a 200 with a field this version does not know as recorded', async () => {
    expect(
      await apiWith(reply(200, { ok: true, added: 1 })).recordReprintDecision(ID, BODY),
    ).toEqual({ status: 'recorded' });
  });

  it('treats a network failure as unclear for lack of connection', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));

    expect(await apiWith(fetchImpl).recordReprintDecision(ID, BODY)).toEqual({
      status: 'unclear',
      cause: 'connection',
    });
  });
});
