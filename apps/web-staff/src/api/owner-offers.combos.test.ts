import { describe, expect, it, vi } from 'vitest';
import { clientRouteOf } from '../error-report/client-error-report';
import { createOwnerOffersApi } from './owner-offers';

// Kombis des Inhabers an der Grenze (ADR 0065, Nachtrag 2026-11-19): nie ein Wurf, je Antwort ein typisiertes
// Ergebnis. Eine fachliche Ablehnung nennt den Bestandteil (ab 0) und, wo es um Gerichte geht, deren IDs; was kein
// sicheres Ja oder Nein ist, heißt beim Speichern `unclear`, beim Lesen `failed`. Erfundene Testdaten.

const COMBO = '66666666-6666-4666-8666-666666666661';
const CATEGORY = '66666666-6666-4666-8666-666666666662';
const SIZE = '66666666-6666-4666-8666-666666666663';
const DISH = '66666666-6666-4666-8666-666666666664';
const KEY = '77777777-7777-4777-8777-777777777777';

const COMPONENT = {
  quantity: 2,
  included_topping_count: 2,
  selection: {
    mode: 'category',
    category: { id: CATEGORY, name: 'Pizza', archived: false },
    size: { id: SIZE, name: 'groß', archived: false },
  },
  entries: [],
  matched_item_count: 8,
  included_toppings: [
    { name: 'extra käse', offered: true },
    { name: 'oliven', offered: false },
  ],
  available_toppings: [{ key: 'extra käse', name: 'Extra Käse' }],
} as const;

const READ = {
  combos: [
    {
      id: COMBO,
      name: 'Familienkombi (erfunden)',
      price_cents: 2590,
      weekdays: [5, 6, 0],
      holidays: true,
      order_types: ['delivery', 'pickup', 'takeaway'],
      active: true,
      components: [COMPONENT],
      cheapest_list_price_sum_cents: 2700,
      applies_today: false,
      warnings: [{ code: 'topping_not_offered', component_index: 0 }],
    },
  ],
  unreadable: [],
};

const SELECTION = {
  mode: 'category',
  category_id: CATEGORY,
  size_id: SIZE,
  excluded_item_ids: [],
} as const;

const CREATE_BODY = {
  name: 'Familienkombi (erfunden)',
  price_cents: 2590,
  weekdays: [5],
  order_types: ['delivery'],
  active: true,
  components: [
    {
      quantity: 2,
      included_topping_count: 1,
      included_toppings: ['extra käse'],
      selection: SELECTION,
    },
  ],
  idempotency_key: KEY,
} as const;

const UPDATE_BODY = { price_cents: 2490, idempotency_key: KEY } as const;

function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers })),
  );
}

const apiWith = (fetchImpl: typeof fetch) => createOwnerOffersApi(fetchImpl, 1000);
const offline = () => vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));

describe('getCombos', () => {
  it('reads the combos of the own restaurant from their own path', async () => {
    const fetchImpl = reply(200, READ);
    expect(await apiWith(fetchImpl).getCombos()).toEqual({ status: 'ok', combos: READ });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/offers/combos');
    expect(init?.method).toBe('GET');
    expect(init?.credentials).toBe('same-origin');
  });

  it.each([
    [401, { error: 'unauthorized' }, 'session_expired'],
    [403, { error: 'forbidden' }, 'failed'],
    [500, { error: 'x' }, 'failed'],
    [200, { combos: 'kaputt', unreadable: [] }, 'failed'],
  ])('maps %i %j to %s', async (status, body, expected) => {
    expect(await apiWith(reply(status, body)).getCombos()).toEqual({ status: expected });
  });

  it('calls a network failure failed without throwing', async () => {
    await expect(apiWith(offline()).getCombos()).resolves.toEqual({ status: 'failed' });
  });
});

// Ablehnungen, die Anlegen und Ändern gleich lesen.
const SAVE_REJECTIONS: readonly (readonly [number, unknown, unknown])[] = [
  [404, { error: 'not_found' }, { status: 'not_found' }],
  [403, { error: 'forbidden' }, { status: 'forbidden' }],
  [401, { error: 'unauthorized' }, { status: 'session_expired' }],
  [
    400,
    { error: 'invalid_input', issues: [{ path: 'components.0.quantity', code: 'too_big' }] },
    { status: 'invalid', paths: ['components.0.quantity'] },
  ],
  [
    409,
    { ok: false, error: 'no_components' },
    { status: 'conflict', error: 'no_components', componentIndex: null, itemIds: [] },
  ],
  [
    409,
    { ok: false, error: 'toppings_missing', component_index: 1 },
    { status: 'conflict', error: 'toppings_missing', componentIndex: 1, itemIds: [] },
  ],
  [
    409,
    { ok: false, error: 'size_not_priced', component_index: 0, item_ids: [DISH] },
    { status: 'conflict', error: 'size_not_priced', componentIndex: 0, itemIds: [DISH] },
  ],
  [409, { ok: false, error: 'idempotency_key_reused' }, { status: 'key_reused' }],
  // Ein Code des Tagespreises ohne Stelle ist hier keine bekannte Form.
  [409, { ok: false, error: 'no_items' }, { status: 'unclear' }],
  [502, { error: 'x' }, { status: 'unclear' }],
];

describe('createCombo', () => {
  it('posts the body unchanged to the combo path and answers with the new id', async () => {
    const fetchImpl = reply(201, { ok: true, offerId: COMBO });
    expect(await apiWith(fetchImpl).createCombo(CREATE_BODY)).toEqual({
      status: 'ok',
      offerId: COMBO,
    });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/offers/combos');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual(CREATE_BODY);
  });

  it.each(SAVE_REJECTIONS)('maps %i %j', async (status, body, expected) => {
    expect(await apiWith(reply(status, body)).createCombo(CREATE_BODY)).toEqual(expected);
  });

  it('marks a request still running elsewhere as repeatable, with its wait', async () => {
    const outcome = await apiWith(
      reply(409, { ok: false, error: 'request_in_progress' }, { 'retry-after': '1' }),
    ).createCombo(CREATE_BODY);
    expect(outcome).toEqual({ status: 'in_progress', retryAfterSeconds: 1 });
  });

  it('calls a network failure unclear without throwing', async () => {
    await expect(apiWith(offline()).createCombo(CREATE_BODY)).resolves.toEqual({
      status: 'unclear',
    });
  });
});

describe('updateCombo', () => {
  it('posts the change to the path of the combo and reports changed', async () => {
    const fetchImpl = reply(200, { ok: true, changed: true });
    expect(await apiWith(fetchImpl).updateCombo(COMBO, UPDATE_BODY)).toEqual({
      status: 'ok',
      changed: true,
    });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/offers/combos/${COMBO}`);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual(UPDATE_BODY);
  });

  it.each(SAVE_REJECTIONS)('maps %i %j', async (status, body, expected) => {
    expect(await apiWith(reply(status, body)).updateCombo(COMBO, UPDATE_BODY)).toEqual(expected);
  });
});

describe('comboToppings', () => {
  it('asks for the toppings of an unsaved selection', async () => {
    const toppings = [{ key: 'extra käse', name: 'Extra Käse' }];
    const fetchImpl = reply(200, { available_toppings: toppings });
    expect(await apiWith(fetchImpl).comboToppings({ selection: SELECTION })).toEqual({
      status: 'ok',
      toppings,
    });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/offers/combos/toppings');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ selection: SELECTION });
  });

  it.each([
    [401, { error: 'unauthorized' }, 'session_expired'],
    [400, { error: 'invalid_input' }, 'failed'],
    [500, { error: 'x' }, 'failed'],
    [200, { available_toppings: [{ key: 'käse' }] }, 'failed'],
  ])('maps %i %j to %s', async (status, body, expected) => {
    expect(await apiWith(reply(status, body)).comboToppings({ selection: SELECTION })).toEqual({
      status: expected,
    });
  });

  it('calls a network failure failed without throwing', async () => {
    await expect(apiWith(offline()).comboToppings({ selection: SELECTION })).resolves.toEqual({
      status: 'failed',
    });
  });
});

describe('route patterns of the combos', () => {
  it('reports every combo path under its own pattern', () => {
    expect(clientRouteOf('/api/offers/combos')).toBe('/api/offers/combos');
    expect(clientRouteOf(`/api/offers/combos/${COMBO}`)).toBe('/api/offers/combos/:id');
    expect(clientRouteOf('/api/offers/combos/toppings')).toBe('/api/offers/combos/toppings');
  });
});

// Ein neuerer Server darf in einer Ablehnung Felder schicken, die diese Fassung nicht kennt (ADR 0025, Nachtrag).
describe('rejections with a field this version does not know', () => {
  it('reads the combos without the field and does not pass it on', async () => {
    const body = { ...READ, extra: true, combos: READ.combos.map((c) => ({ ...c, extra: 1 })) };
    expect(await apiWith(reply(200, body)).getCombos()).toEqual({ status: 'ok', combos: READ });
  });

  it.each([
    [
      { ok: false, error: 'no_components', added: 1 },
      { status: 'conflict', error: 'no_components', componentIndex: null, itemIds: [] },
    ],
    [
      { ok: false, error: 'toppings_missing', component_index: 1, added: 1 },
      { status: 'conflict', error: 'toppings_missing', componentIndex: 1, itemIds: [] },
    ],
    [
      { ok: false, error: 'size_not_priced', component_index: 0, item_ids: [DISH], added: 1 },
      { status: 'conflict', error: 'size_not_priced', componentIndex: 0, itemIds: [DISH] },
    ],
    // Ein Code des Tagespreises bleibt hier unbekannt, auch mit fremden Feldern.
    [{ ok: false, error: 'no_items', added: 1 }, { status: 'unclear' }],
    [{ ok: false, error: 'toppings_missing', added: 1 }, { status: 'unclear' }],
  ])('createCombo maps 409 %j', async (body, expected) => {
    expect(await apiWith(reply(409, body)).createCombo(CREATE_BODY)).toEqual(expected);
  });
});
