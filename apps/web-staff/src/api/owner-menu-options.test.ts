import { describe, expect, it, vi } from 'vitest';
import { createOwnerMenuApi } from './owner-menu';

// Schreibwege der Extras an der Grenze: nie ein Wurf, je Antwort ein typisiertes Ergebnis; was kein sicheres Ja oder
// Nein ist, heißt `unclear`. Erfundene Testdaten.

const ITEM = '11111111-1111-4111-8111-111111111111';
const OPTION = '22222222-2222-4222-8222-222222222222';
const SMALL = '33333333-3333-4333-8333-333333333333';

function reply(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

function apiWith(fetchImpl: typeof fetch) {
  return createOwnerMenuApi(fetchImpl, 1000);
}

const surcharges = [{ variant_id: SMALL, surcharge_cents: 120 }];

describe('createOption', () => {
  const body = { name: 'Käse (erfunden)', surcharges, idempotency_key: 'extra-1' };

  it('posts the body to the dish and returns the new id', async () => {
    const fetchImpl = reply(201, { ok: true, optionId: OPTION });
    expect(await apiWith(fetchImpl).createOption(ITEM, body)).toEqual({
      status: 'ok',
      optionId: OPTION,
    });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/menu/items/${ITEM}/options`);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it('answers name_taken and price_missing for those conflicts, unclear for anything else', async () => {
    for (const error of ['name_taken', 'price_missing'] as const) {
      expect(await apiWith(reply(409, { ok: false, error })).createOption(ITEM, body)).toEqual({
        status: error,
      });
    }
    expect(await apiWith(reply(201, { ok: true })).createOption(ITEM, body)).toEqual({
      status: 'unclear',
    });
    expect(await apiWith(reply(500, {})).createOption(ITEM, body)).toEqual({ status: 'unclear' });
  });
});

describe('extra commands', () => {
  it.each([
    ['changeOptionPrices', 'prices', { surcharges }],
    ['archiveOption', 'archive', {}],
    ['restoreOption', 'restore', {}],
  ] as const)('%s posts to /menu/options/:id/%s', async (method, way, body) => {
    const fetchImpl = reply(200, { ok: true, changed: false });
    const api = apiWith(fetchImpl);
    const outcome =
      method === 'changeOptionPrices'
        ? await api.changeOptionPrices(OPTION, { surcharges })
        : await api[method](OPTION);
    expect(outcome).toEqual({ status: 'ok', changed: false });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/menu/options/${OPTION}/${way}`);
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it('answers not_found, forbidden and session_expired by status', async () => {
    const api = (status: number) => apiWith(reply(status, { error: 'x' }));
    expect(await api(404).archiveOption(OPTION)).toEqual({ status: 'not_found' });
    expect(await api(403).restoreOption(OPTION)).toEqual({ status: 'forbidden' });
    expect(await api(401).changeOptionPrices(OPTION, { surcharges })).toEqual({
      status: 'session_expired',
    });
  });
});
