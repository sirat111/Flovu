import { describe, expect, it, vi } from 'vitest';
import { clientRouteOf } from '../error-report/client-error-report';
import { createOwnerOffersApi } from './owner-offers';

// Angebote des Inhabers an der Grenze: nie ein Wurf, je Antwort ein typisiertes Ergebnis. Was kein sicheres Ja oder
// Nein ist (Netz, Zeitlimit, 5xx, unverständliche Antwort), heißt beim Schalten `unclear`, beim Lesen `failed`.
// Erfundene Testdaten.

const OFFER = '44444444-4444-4444-8444-444444444441';
const CATEGORY = '44444444-4444-4444-8444-444444444442';
const SIZE = '44444444-4444-4444-8444-444444444443';
const DISH = '44444444-4444-4444-8444-444444444444';

const READ = {
  offers: [
    {
      id: OFFER,
      name: 'Pizzatag (erfunden)',
      price_cents: 600,
      weekdays: [1],
      order_types: ['delivery', 'pickup', 'takeaway'],
      active: true,
      selection: {
        mode: 'category',
        category: { id: CATEGORY, name: 'Pizza', archived: false },
        size: { id: SIZE, name: '28 cm', archived: false },
      },
      entries: [],
      matched_item_count: 12,
      not_cheaper_items: [{ id: DISH, item_number: '23', name: 'Calzone (erfunden)' }],
    },
  ],
  incomplete: [],
};

function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers })),
  );
}

function apiWith(fetchImpl: typeof fetch) {
  return createOwnerOffersApi(fetchImpl, 1000);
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

describe('getOffers', () => {
  it('reads the offers of the own restaurant', async () => {
    const fetchImpl = reply(200, READ);
    expect(await apiWith(fetchImpl).getOffers()).toEqual({ status: 'ok', offers: READ });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/offers');
    expect(init?.method).toBe('GET');
    expect(init?.credentials).toBe('same-origin');
  });

  it.each([
    [401, { error: 'unauthorized' }, 'session_expired'],
    [403, { error: 'forbidden' }, 'failed'],
    [429, { error: 'too_many_requests' }, 'failed'],
    [500, { error: 'x' }, 'failed'],
    [200, { offers: 'kaputt', incomplete: [] }, 'failed'],
    // Ein Feld mehr ist keine bekannte Form: Es wird nicht durchgereicht.
    [200, { ...READ, extra: true }, 'failed'],
    // Ein Gericht ohne Namen ist keine bekannte Form.
    [
      200,
      {
        ...READ,
        offers: [{ ...READ.offers[0], not_cheaper_items: [{ id: DISH, item_number: null }] }],
      },
      'failed',
    ],
  ])('maps %i %j to %s', async (status, body, expected) => {
    expect(await apiWith(reply(status, body)).getOffers()).toEqual({ status: expected });
  });

  it('calls a network failure failed without throwing', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    await expect(apiWith(fetchImpl).getOffers()).resolves.toEqual({ status: 'failed' });
  });

  it('gives up after its own time limit and calls it failed', async () => {
    await expect(createOwnerOffersApi(hanging(), 5).getOffers()).resolves.toEqual({
      status: 'failed',
    });
  });
});

describe('setActive', () => {
  it('posts the wanted state to the path of the offer and reports changed', async () => {
    const fetchImpl = reply(200, { ok: true, changed: true });
    expect(await apiWith(fetchImpl).setActive(OFFER, false)).toEqual({
      status: 'ok',
      changed: true,
    });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/offers/${OFFER}/active`);
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    expect(JSON.parse(String(init?.body))).toEqual({ active: false });
  });

  it('reports a state that already held as unchanged', async () => {
    expect(await apiWith(reply(200, { ok: true, changed: false })).setActive(OFFER, true)).toEqual({
      status: 'ok',
      changed: false,
    });
  });

  it.each([
    [404, { error: 'not_found' }, { status: 'not_found' }],
    [403, { error: 'forbidden' }, { status: 'forbidden' }],
    [
      400,
      { error: 'invalid_input', issues: [{ path: 'active', code: 'invalid_type' }] },
      {
        status: 'invalid',
        paths: ['active'],
      },
    ],
    [400, { error: 'invalid_input' }, { status: 'invalid', paths: [] }],
    [401, { error: 'unauthorized' }, { status: 'session_expired' }],
    // Beim Schalten gibt es keine fachliche Ablehnung: Eine 409 ist kein sicheres Nein.
    [409, { ok: false, error: 'no_items' }, { status: 'unclear' }],
    [502, { error: 'x' }, { status: 'unclear' }],
    [200, { ok: true }, { status: 'unclear' }],
    [200, { ok: true, changed: true, extra: 1 }, { status: 'unclear' }],
  ])('maps %i %j', async (status, body, expected) => {
    expect(await apiWith(reply(status, body)).setActive(OFFER, false)).toEqual(expected);
  });

  it('passes the wait of a brake on', async () => {
    const outcome = await apiWith(
      reply(429, { error: 'too_many_requests' }, { 'retry-after': '30' }),
    ).setActive(OFFER, true);
    expect(outcome).toEqual({ status: 'rate_limited', retryAfterSeconds: 30 });
  });

  it('calls a network failure unclear without throwing', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    await expect(apiWith(fetchImpl).setActive(OFFER, true)).resolves.toEqual({
      status: 'unclear',
    });
  });

  it('gives up after its own time limit and calls it unclear', async () => {
    await expect(createOwnerOffersApi(hanging(), 5).setActive(OFFER, true)).resolves.toEqual({
      status: 'unclear',
    });
  });
});

describe('route patterns', () => {
  it('reports both paths under their own pattern, not as unmatched', () => {
    expect(clientRouteOf('/api/offers')).toBe('/api/offers');
    expect(clientRouteOf(`/api/offers/${OFFER}/active`)).toBe('/api/offers/:id/active');
  });
});
