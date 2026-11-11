import { describe, expect, it, vi } from 'vitest';
import { createOwnerMenuApi } from './owner-menu';

// Schreibwege der Größen und der Preise je Größe (ADR 0054) an der Grenze: nie ein Wurf, je Antwort ein typisiertes
// Ergebnis; was kein sicheres Ja oder Nein ist, heißt `unclear`. Erfundene Testdaten.

const CATEGORY = '44444444-4444-4444-8444-444444444444';
const SIZE = '55555555-5555-4555-8555-555555555555';
const ITEM = '66666666-6666-4666-8666-666666666666';
const VARIANT = '77777777-7777-4777-8777-777777777777';

function reply(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

function apiWith(fetchImpl: typeof fetch) {
  return createOwnerMenuApi(fetchImpl, 1000);
}

describe('createSize', () => {
  it('posts the name with its key to the category and returns the new id', async () => {
    const fetchImpl = reply(201, { ok: true, sizeId: SIZE });
    const body = { name: 'Party', idempotency_key: 'size-1' };
    expect(await apiWith(fetchImpl).createSize(CATEGORY, body)).toEqual({
      status: 'ok',
      sizeId: SIZE,
    });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/menu/categories/${CATEGORY}/sizes`);
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it('answers too_many_sizes and name_taken for those conflicts', async () => {
    for (const error of ['too_many_sizes', 'name_taken'] as const) {
      expect(
        await apiWith(reply(409, { ok: false, error })).createSize(CATEGORY, {
          name: 'Party',
          idempotency_key: 'k',
        }),
      ).toEqual({ status: error });
    }
  });
});

describe('size commands', () => {
  it.each([
    ['renameSize', `/api/menu/sizes/${SIZE}/name`, { name: 'Familie' }],
    ['moveSize', `/api/menu/sizes/${SIZE}/position`, { position: 0 }],
    ['removeSize', `/api/menu/sizes/${SIZE}/archive`, {}],
  ] as const)('%s posts to %s', async (method, path, body) => {
    const fetchImpl = reply(200, { ok: true, changed: true });
    const api = apiWith(fetchImpl);
    const outcome =
      method === 'renameSize'
        ? await api.renameSize(SIZE, 'Familie')
        : method === 'moveSize'
          ? await api.moveSize(SIZE, 0)
          : await api.removeSize(SIZE);
    expect(outcome).toEqual({ status: 'ok', changed: true });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(path);
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it('names the dishes that would be left without a price', async () => {
    expect(
      await apiWith(
        reply(409, { ok: false, error: 'would_leave_item_without_price', item_ids: [ITEM] }),
      ).removeSize(SIZE),
    ).toEqual({ status: 'would_leave_item_without_price', itemIds: [ITEM] });
  });
});

describe('price per size', () => {
  it('sets a price with surcharges and reads the id of the price, as the server answers', async () => {
    const body = { size_id: SIZE, price_cents: 1890, surcharges: [] };
    expect(
      await apiWith(reply(200, { ok: true, changed: true, variantId: VARIANT })).setSizePrice(
        ITEM,
        body,
      ),
    ).toEqual({ status: 'ok', changed: true, variantId: VARIANT });
    // Ohne die ID ist die Antwort nicht die des Servers.
    expect(await apiWith(reply(200, { ok: true, changed: true })).setSizePrice(ITEM, body)).toEqual(
      { status: 'unclear' },
    );
  });

  it('posts setting and removing a price to the dish', async () => {
    const fetchImpl = reply(200, { ok: true, changed: true, variantId: VARIANT });
    const api = apiWith(fetchImpl);
    const body = { size_id: SIZE, price_cents: 1890, surcharges: [] };
    await api.setSizePrice(ITEM, body);
    await api.removeSizePrice(ITEM, SIZE);
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      `/api/menu/items/${ITEM}/size-price`,
      `/api/menu/items/${ITEM}/size-price/remove`,
    ]);
    expect(JSON.parse(String(fetchImpl.mock.calls[1]?.[1]?.body))).toEqual({ size_id: SIZE });
  });

  it.each(['last_price', 'has_single_price', 'price_missing'] as const)(
    'answers %s for that conflict',
    async (error) => {
      expect(
        await apiWith(reply(409, { ok: false, error })).setSizePrice(ITEM, {
          size_id: SIZE,
          price_cents: 1,
        }),
      ).toEqual({ status: error });
    },
  );
});
