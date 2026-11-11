import { describe, expect, it, vi } from 'vitest';
import { createOwnerMenuApi } from './owner-menu';

// Schreibwege der Zutatenpflege an der Grenze: nie ein Wurf, je Antwort ein typisiertes Ergebnis. Was kein
// sicheres Ja oder Nein ist (Netz, Zeitlimit, 5xx, unverständliche Antwort), heißt `unclear`: Wiederholen ist
// ungefährlich, der Server antwortet dann `changed: false` oder `name_taken`. Erfundene Testdaten.

const ITEM = '11111111-1111-4111-8111-111111111111';
const INGREDIENT = '22222222-2222-4222-8222-222222222222';

function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers })),
  );
}

function apiWith(fetchImpl: typeof fetch) {
  return createOwnerMenuApi(fetchImpl, 1000);
}

describe('createIngredient', () => {
  const body = { name: 'Zwiebeln (erfunden)', credit_cents: 120 };

  it('posts the body to the dish and returns the new id', async () => {
    const fetchImpl = reply(201, { ok: true, ingredientId: INGREDIENT });
    const outcome = await apiWith(fetchImpl).createIngredient(ITEM, body);
    expect(outcome).toEqual({ status: 'ok', ingredientId: INGREDIENT });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/menu/items/${ITEM}/ingredients`);
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.redirect).toBe('error');
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it('answers name_taken for that conflict', async () => {
    const outcome = await apiWith(reply(409, { ok: false, error: 'name_taken' })).createIngredient(
      ITEM,
      body,
    );
    expect(outcome).toEqual({ status: 'name_taken' });
  });

  it('calls a 201 it does not understand unclear, never a success', async () => {
    const outcome = await apiWith(reply(201, { ok: true })).createIngredient(ITEM, body);
    expect(outcome).toEqual({ status: 'unclear' });
  });

  it('calls another conflict unclear', async () => {
    const outcome = await apiWith(reply(409, { ok: false, error: 'other' })).createIngredient(
      ITEM,
      body,
    );
    expect(outcome).toEqual({ status: 'unclear' });
  });

  it.each([
    [401, 'session_expired'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [400, 'invalid'],
    [500, 'unclear'],
  ])('maps %i to %s', async (status, expected) => {
    const outcome = await apiWith(reply(status, { error: 'x' })).createIngredient(ITEM, body);
    expect(outcome).toEqual({ status: expected });
  });

  it('passes the wait of a brake on', async () => {
    const outcome = await apiWith(
      reply(429, { error: 'too_many_requests' }, { 'retry-after': '30' }),
    ).createIngredient(ITEM, body);
    expect(outcome).toEqual({ status: 'rate_limited', retryAfterSeconds: 30 });
  });

  it('calls a network failure unclear without throwing', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    await expect(apiWith(fetchImpl).createIngredient(ITEM, body)).resolves.toEqual({
      status: 'unclear',
    });
  });
});

describe('updateIngredient', () => {
  it('posts the change to the ingredient and reports whether it changed anything', async () => {
    const fetchImpl = reply(200, { ok: true, changed: false });
    const outcome = await apiWith(fetchImpl).updateIngredient(INGREDIENT, { credit_cents: 50 });
    expect(outcome).toEqual({ status: 'ok', changed: false });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/menu/ingredients/${INGREDIENT}`);
    expect(JSON.parse(String(init?.body))).toEqual({ credit_cents: 50 });
  });

  it('answers name_taken and unclear like creating', async () => {
    expect(
      await apiWith(reply(409, { ok: false, error: 'name_taken' })).updateIngredient(INGREDIENT, {
        name: 'Mais (erfunden)',
      }),
    ).toEqual({ status: 'name_taken' });
    expect(
      await apiWith(reply(200, { changed: true })).updateIngredient(INGREDIENT, {
        credit_cents: 1,
      }),
    ).toEqual({ status: 'unclear' });
  });
});

describe('archiveIngredient', () => {
  it('posts an empty body to the archive path', async () => {
    const fetchImpl = reply(200, { ok: true, changed: true });
    const outcome = await apiWith(fetchImpl).archiveIngredient(INGREDIENT);
    expect(outcome).toEqual({ status: 'ok', changed: true });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/menu/ingredients/${INGREDIENT}/archive`);
    expect(JSON.parse(String(init?.body))).toEqual({});
  });
});

// Kartenpflege je Gericht (FA-12): dieselbe Grenze wie bei den Zutaten. Anlegen trägt einen Schlüssel, damit eine
// Wiederholung nach unklarem Ausgang kein zweites Gericht anlegt.

const CATEGORY = '33333333-3333-4333-8333-333333333333';
const VARIANT = '44444444-4444-4444-8444-444444444444';

describe('getMaintenance', () => {
  const read = {
    categories: [{ id: CATEGORY, name: 'Pizza (erfunden)', sizes: [] }],
    archived: [
      {
        id: ITEM,
        name: 'Pizza Hawaii (erfunden)',
        item_number: '31',
        category_id: CATEGORY,
        archived_at: '2026-11-03T18:00:00.000Z',
        variants: [{ id: VARIANT, name: 'klein', price_cents: 800 }],
      },
    ],
    items: [
      { id: VARIANT, tax_rate: 'reduced', allergens: ['gluten'], removed_options: [], sizes: [] },
    ],
  };

  it('reads the categories and the dishes taken off the menu', async () => {
    const fetchImpl = reply(200, read);
    const outcome = await apiWith(fetchImpl).getMaintenance();
    expect(outcome).toEqual({ status: 'ok', maintenance: read });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/menu/maintenance');
    expect(init?.method).toBe('GET');
    expect(init?.credentials).toBe('same-origin');
  });

  it.each([
    [401, read, 'session_expired'],
    [403, { error: 'forbidden' }, 'failed'],
    [500, { error: 'x' }, 'failed'],
    [200, { categories: [] }, 'failed'],
  ])('maps %i to %s', async (status, body, expected) => {
    expect(await apiWith(reply(status, body)).getMaintenance()).toEqual({ status: expected });
  });

  it('calls a network failure failed without throwing', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    await expect(apiWith(fetchImpl).getMaintenance()).resolves.toEqual({ status: 'failed' });
  });
});

describe('createItem', () => {
  const body = {
    category_id: CATEGORY,
    name: 'Pizza Spezial (erfunden)',
    tax_rate: 'reduced' as const,
    variants: [{ name: 'klein', price_cents: 850 }],
    idempotency_key: '5f0c6a3e-9d1b-4c2a-8e7f-1a2b3c4d5e6f',
  };

  it('posts the dish and returns the new id', async () => {
    const fetchImpl = reply(201, { ok: true, itemId: ITEM, variantIds: [VARIANT] });
    expect(await apiWith(fetchImpl).createItem(body)).toEqual({ status: 'ok', itemId: ITEM });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/menu/items');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it.each([
    ['price_missing', 'price_missing'],
    ['item_number_taken', 'item_number_taken'],
    ['idempotency_key_reused', 'idempotency_key_reused'],
    ['something_else', 'unclear'],
  ])('maps the conflict %s to %s', async (error, expected) => {
    const outcome = await apiWith(reply(409, { ok: false, error })).createItem(body);
    expect(outcome).toEqual({ status: expected });
  });

  it('calls a 201 it does not understand unclear', async () => {
    expect(await apiWith(reply(201, { ok: true })).createItem(body)).toEqual({ status: 'unclear' });
  });
});

describe('item commands', () => {
  it.each([
    [
      'changePrices',
      (api: ReturnType<typeof apiWith>) =>
        api.changePrices(ITEM, { variant_prices: [{ variant_id: VARIANT, price_cents: 990 }] }),
      `/api/menu/items/${ITEM}/prices`,
      { variant_prices: [{ variant_id: VARIANT, price_cents: 990 }] },
    ],
    [
      'setAvailability',
      (api: ReturnType<typeof apiWith>) => api.setAvailability(ITEM, false),
      `/api/menu/items/${ITEM}/availability`,
      { available: false },
    ],
    [
      'archiveItem',
      (api: ReturnType<typeof apiWith>) => api.archiveItem(ITEM),
      `/api/menu/items/${ITEM}/archive`,
      {},
    ],
    [
      'restoreItem',
      (api: ReturnType<typeof apiWith>) => api.restoreItem(ITEM),
      `/api/menu/items/${ITEM}/restore`,
      {},
    ],
  ])('%s posts to its way and reports whether it changed', async (_name, call, url, sent) => {
    const fetchImpl = reply(200, { ok: true, changed: false });
    expect(await call(apiWith(fetchImpl))).toEqual({ status: 'ok', changed: false });
    const [calledUrl, init] = fetchImpl.mock.calls[0] ?? [];
    expect(calledUrl).toBe(url);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual(sent);
  });

  it.each([
    [403, 'forbidden'],
    [404, 'not_found'],
    [500, 'unclear'],
  ])('maps %i to %s', async (status, expected) => {
    expect(await apiWith(reply(status, { error: 'x' })).setAvailability(ITEM, true)).toEqual({
      status: expected,
    });
  });
});
