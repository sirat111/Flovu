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
      holidays: false,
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
      applies_today: true,
    },
  ],
  upcoming_holidays: [],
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
    // Ein Feld, das diese Fassung nicht kennt, wird überlesen.
    [200, { ok: true, changed: true, extra: 1 }, { status: 'ok', changed: true }],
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

const KEY = '55555555-5555-4555-8555-555555555555';

const CREATE_BODY = {
  name: 'Pizzatag (erfunden)',
  price_cents: 600,
  weekdays: [1],
  order_types: ['delivery', 'pickup', 'takeaway'],
  active: true,
  selection: { mode: 'category', category_id: CATEGORY, size_id: SIZE, excluded_item_ids: [] },
  idempotency_key: KEY,
} as const;

const UPDATE_BODY = { price_cents: 550, idempotency_key: KEY } as const;

// Die Antworten, die Anlegen und Ändern gleich lesen: alles außer dem Erfolg.
const SAVE_REJECTIONS: readonly (readonly [number, unknown, unknown])[] = [
  [404, { error: 'not_found' }, { status: 'not_found' }],
  [403, { error: 'forbidden' }, { status: 'forbidden' }],
  [
    400,
    { error: 'invalid_input', issues: [{ path: 'selection.size_id', code: 'invalid_format' }] },
    { status: 'invalid', paths: ['selection.size_id'] },
  ],
  [401, { error: 'unauthorized' }, { status: 'session_expired' }],
  [409, { ok: false, error: 'no_items' }, { status: 'conflict', error: 'no_items', itemIds: [] }],
  [
    409,
    { ok: false, error: 'size_not_priced', item_ids: [DISH] },
    { status: 'conflict', error: 'size_not_priced', itemIds: [DISH] },
  ],
  [
    409,
    { ok: false, error: 'exclude_outside_category', item_ids: [DISH] },
    { status: 'conflict', error: 'exclude_outside_category', itemIds: [DISH] },
  ],
  [
    409,
    { ok: false, error: 'size_not_in_category', item_ids: [] },
    { status: 'conflict', error: 'size_not_in_category', itemIds: [] },
  ],
  [
    409,
    { ok: false, error: 'overlapping_sizes', item_ids: [DISH] },
    { status: 'conflict', error: 'overlapping_sizes', itemIds: [DISH] },
  ],
  [
    409,
    { ok: false, error: 'item_duplicate', item_ids: [DISH] },
    { status: 'conflict', error: 'item_duplicate', itemIds: [DISH] },
  ],
  [409, { ok: false, error: 'idempotency_key_reused' }, { status: 'key_reused' }],
  // Unbekannter Code oder fremde Form: kein sicheres Nein.
  [409, { ok: false, error: 'something_else' }, { status: 'unclear' }],
  [502, { error: 'x' }, { status: 'unclear' }],
];

describe('create', () => {
  it('posts the body unchanged and answers with the new id', async () => {
    const fetchImpl = reply(201, { ok: true, offerId: OFFER });
    expect(await apiWith(fetchImpl).create(CREATE_BODY)).toEqual({ status: 'ok', offerId: OFFER });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/offers');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    expect(JSON.parse(String(init?.body))).toEqual(CREATE_BODY);
  });

  it.each(SAVE_REJECTIONS)('maps %i %j', async (status, body, expected) => {
    expect(await apiWith(reply(status, body)).create(CREATE_BODY)).toEqual(expected);
  });

  it('calls a success in an unknown form unclear', async () => {
    expect(await apiWith(reply(201, { ok: true })).create(CREATE_BODY)).toEqual({
      status: 'unclear',
    });
  });

  it('marks a request still running elsewhere as repeatable, with its wait', async () => {
    const outcome = await apiWith(
      reply(409, { ok: false, error: 'request_in_progress' }, { 'retry-after': '1' }),
    ).create(CREATE_BODY);
    expect(outcome).toEqual({ status: 'in_progress', retryAfterSeconds: 1 });
  });

  it('passes the wait of a brake on', async () => {
    const outcome = await apiWith(
      reply(429, { error: 'too_many_requests' }, { 'retry-after': '20' }),
    ).create(CREATE_BODY);
    expect(outcome).toEqual({ status: 'rate_limited', retryAfterSeconds: 20 });
  });

  it('calls a network failure and its own time limit unclear without throwing', async () => {
    const offline = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    await expect(apiWith(offline).create(CREATE_BODY)).resolves.toEqual({ status: 'unclear' });
    await expect(createOwnerOffersApi(hanging(), 5).create(CREATE_BODY)).resolves.toEqual({
      status: 'unclear',
    });
  });
});

describe('update', () => {
  it('posts the patch to the path of the offer and reports changed', async () => {
    const fetchImpl = reply(200, { ok: true, changed: false });
    expect(await apiWith(fetchImpl).update(OFFER, UPDATE_BODY)).toEqual({
      status: 'ok',
      changed: false,
    });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/offers/${OFFER}`);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual(UPDATE_BODY);
  });

  it.each(SAVE_REJECTIONS)('maps %i %j', async (status, body, expected) => {
    expect(await apiWith(reply(status, body)).update(OFFER, UPDATE_BODY)).toEqual(expected);
  });

  it('marks a request still running elsewhere as repeatable, with its wait', async () => {
    const outcome = await apiWith(
      reply(409, { ok: false, error: 'request_in_progress' }, { 'retry-after': '2' }),
    ).update(OFFER, UPDATE_BODY);
    expect(outcome).toEqual({ status: 'in_progress', retryAfterSeconds: 2 });
  });

  it('calls a network failure unclear without throwing', async () => {
    const offline = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    await expect(apiWith(offline).update(OFFER, UPDATE_BODY)).resolves.toEqual({
      status: 'unclear',
    });
  });
});

describe('archive', () => {
  it('posts an empty body to the archive path of the offer', async () => {
    const fetchImpl = reply(200, { ok: true, changed: true });
    expect(await apiWith(fetchImpl).archive(OFFER)).toEqual({ status: 'ok', changed: true });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/offers/${OFFER}/archive`);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({});
  });

  it.each([
    [404, { error: 'not_found' }, { status: 'not_found' }],
    [401, { error: 'unauthorized' }, { status: 'session_expired' }],
    [409, { ok: false, error: 'no_items' }, { status: 'unclear' }],
    [500, { error: 'x' }, { status: 'unclear' }],
  ])('maps %i %j', async (status, body, expected) => {
    expect(await apiWith(reply(status, body)).archive(OFFER)).toEqual(expected);
  });

  it('calls a network failure unclear without throwing', async () => {
    const offline = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    await expect(apiWith(offline).archive(OFFER)).resolves.toEqual({ status: 'unclear' });
  });
});

describe('route patterns', () => {
  it('reports every path under its own pattern, not as unmatched', () => {
    expect(clientRouteOf('/api/offers')).toBe('/api/offers');
    expect(clientRouteOf(`/api/offers/${OFFER}/active`)).toBe('/api/offers/:id/active');
    expect(clientRouteOf(`/api/offers/${OFFER}`)).toBe('/api/offers/:id');
    expect(clientRouteOf(`/api/offers/${OFFER}/archive`)).toBe('/api/offers/:id/archive');
  });
});

// Feiertage der Angebote (ADR 0065, Variante B): eintragen mit Schlüssel, entfernen ohne. Fachliche Ablehnungen kommen
// als Code zurück, damit die Seite sie am Feld nennen kann.
describe('addHoliday', () => {
  const BODY = {
    holiday_date: '2026-12-25',
    label: 'Weihnachten (erfunden)',
    idempotency_key: KEY,
  };

  it('posts the body and reports the id', async () => {
    const fetchImpl = reply(201, { ok: true, holidayId: OFFER });
    expect(await apiWith(fetchImpl).addHoliday(BODY)).toEqual({ status: 'ok', holidayId: OFFER });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/offer-holidays');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual(BODY);
  });

  it.each([
    ['holiday_exists', { status: 'conflict', error: 'holiday_exists' }],
    ['date_in_past', { status: 'conflict', error: 'date_in_past' }],
    ['date_too_far', { status: 'conflict', error: 'date_too_far' }],
    ['idempotency_key_reused', { status: 'key_reused' }],
  ])('maps 409 %s', async (error, expected) => {
    expect(await apiWith(reply(409, { ok: false, error })).addHoliday(BODY)).toEqual(expected);
  });

  it('maps 409 request_in_progress with its wait, a foreign 409 as unclear, 429 and 401', async () => {
    expect(
      await apiWith(
        reply(409, { ok: false, error: 'request_in_progress' }, { 'retry-after': '2' }),
      ).addHoliday(BODY),
    ).toEqual({ status: 'in_progress', retryAfterSeconds: 2 });
    expect(await apiWith(reply(409, { ok: false, error: 'no_items' })).addHoliday(BODY)).toEqual({
      status: 'unclear',
    });
    expect(
      await apiWith(reply(429, { error: 'x' }, { 'retry-after': '7' })).addHoliday(BODY),
    ).toEqual({ status: 'rate_limited', retryAfterSeconds: 7 });
    expect(await apiWith(reply(401, { error: 'x' })).addHoliday(BODY)).toEqual({
      status: 'session_expired',
    });
  });
});

describe('removeHoliday', () => {
  it('posts an empty body to the archive path of the holiday', async () => {
    const fetchImpl = reply(200, { ok: true, changed: true });
    expect(await apiWith(fetchImpl).removeHoliday(OFFER)).toEqual({ status: 'ok', changed: true });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/offer-holidays/${OFFER}/archive`);
    expect(JSON.parse(String(init?.body))).toEqual({});
    expect(await apiWith(reply(404, { error: 'not_found' })).removeHoliday(OFFER)).toEqual({
      status: 'not_found',
    });
  });
});

// Ein neuerer Server darf in einer Ablehnung Felder schicken, die diese Fassung nicht kennt (ADR 0025, Nachtrag).
describe('rejections with a field this version does not know', () => {
  it('reads the offers without the field and does not pass it on', async () => {
    const body = { ...READ, extra: true, offers: READ.offers.map((o) => ({ ...o, extra: 1 })) };
    expect(await apiWith(reply(200, body)).getOffers()).toEqual({ status: 'ok', offers: READ });
  });

  const HOLIDAY = {
    holiday_date: '2026-12-25',
    label: 'Weihnachten (erfunden)',
    idempotency_key: KEY,
  };

  it.each([
    [
      { ok: false, error: 'no_items', added: 1 },
      { status: 'conflict', error: 'no_items', itemIds: [] },
    ],
    [
      { ok: false, error: 'size_not_priced', item_ids: [DISH], added: 1 },
      { status: 'conflict', error: 'size_not_priced', itemIds: [DISH] },
    ],
    [{ ok: false, error: 'idempotency_key_reused', added: 1 }, { status: 'key_reused' }],
    // Unbekannter Code und fehlende Pflichtangabe bleiben kein sicheres Nein.
    [{ ok: false, error: 'something_else', added: 1 }, { status: 'unclear' }],
    [{ ok: false, error: 'size_not_priced', added: 1 }, { status: 'unclear' }],
  ])('create maps 409 %j', async (body, expected) => {
    expect(await apiWith(reply(409, body)).create(CREATE_BODY)).toEqual(expected);
  });

  it.each([
    [
      { ok: false, error: 'holiday_exists', added: 1 },
      { status: 'conflict', error: 'holiday_exists' },
    ],
    [{ ok: false, error: 'idempotency_key_reused', added: 1 }, { status: 'key_reused' }],
    [{ ok: false, error: 'no_items', added: 1 }, { status: 'unclear' }],
  ])('addHoliday maps 409 %j', async (body, expected) => {
    expect(await apiWith(reply(409, body)).addHoliday(HOLIDAY)).toEqual(expected);
  });
});
