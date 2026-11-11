import { describe, expect, it, vi } from 'vitest';
import { createOwnerMenuApi } from './owner-menu';

// Umhängen mit Rückfrage, Einheitspreis in eine Größe umwandeln und ein abgenommenes Gericht bepreisen (ADR 0054
// Nachtrag) an der Grenze: nie ein Wurf, je Antwort ein typisiertes Ergebnis. Was beim Umhängen wegfiele, nennt der
// Server; der Client gleicht keine Namen ab. Erfundene Testdaten.

const ITEM = '66666666-6666-4666-8666-666666666666';
const CATEGORY = '77777777-7777-4777-8777-777777777777';
const SIZE = '88888888-8888-4888-8888-888888888888';
const VARIANT = '99999999-9999-4999-8999-999999999999';
const OPTION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function reply(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

function apiWith(fetchImpl: typeof fetch) {
  return createOwnerMenuApi(fetchImpl, 1000);
}

function sent(fetchImpl: ReturnType<typeof reply>): { url: unknown; body: unknown } {
  const [url, init] = fetchImpl.mock.calls[0] ?? [];
  return { url, body: JSON.parse(String(init?.body)) };
}

describe('changeDetails when moving a dish', () => {
  it('reads the prices that would fall away from the question of the server', async () => {
    const fetchImpl = reply(409, {
      ok: false,
      error: 'confirmation_stale',
      dropped_variant_ids: [VARIANT],
    });
    expect(
      await apiWith(fetchImpl).changeDetails(ITEM, {
        category_id: CATEGORY,
        dropped_variant_ids: [],
      }),
    ).toEqual({ status: 'confirmation_stale', droppedVariantIds: [VARIANT] });
    expect(sent(fetchImpl)).toEqual({
      url: `/api/menu/items/${ITEM}/details`,
      body: { category_id: CATEGORY, dropped_variant_ids: [] },
    });
  });

  it('keeps a stale confirmation of allergens without a list as it was', async () => {
    expect(
      await apiWith(reply(409, { ok: false, error: 'confirmation_stale' })).changeDetails(ITEM, {
        category_id: CATEGORY,
      }),
    ).toEqual({ status: 'confirmation_stale' });
  });
});

describe('assignPriceSize', () => {
  it('posts the size the single price becomes', async () => {
    const fetchImpl = reply(200, { ok: true, changed: true });
    expect(await apiWith(fetchImpl).assignPriceSize(ITEM, SIZE)).toEqual({
      status: 'ok',
      changed: true,
    });
    expect(sent(fetchImpl)).toEqual({
      url: `/api/menu/items/${ITEM}/single-price/size`,
      body: { size_id: SIZE },
    });
  });

  it('answers no_single_price when the dish has none any more', async () => {
    expect(
      await apiWith(reply(409, { ok: false, error: 'no_single_price' })).assignPriceSize(
        ITEM,
        SIZE,
      ),
    ).toEqual({ status: 'no_single_price' });
  });
});

describe('setSinglePrice', () => {
  const body = { price_cents: 990, surcharges: [{ option_id: OPTION, surcharge_cents: 100 }] };

  it('posts the price with the surcharges and returns the id of the price', async () => {
    const fetchImpl = reply(200, { ok: true, changed: true, variantId: VARIANT });
    expect(await apiWith(fetchImpl).setSinglePrice(ITEM, body)).toEqual({
      status: 'ok',
      changed: true,
      variantId: VARIANT,
    });
    expect(sent(fetchImpl)).toEqual({ url: `/api/menu/items/${ITEM}/single-price`, body });
  });

  it('answers has_price and price_missing for those conflicts', async () => {
    for (const error of ['has_price', 'price_missing'] as const) {
      expect(await apiWith(reply(409, { ok: false, error })).setSinglePrice(ITEM, body)).toEqual({
        status: error,
      });
    }
  });
});
