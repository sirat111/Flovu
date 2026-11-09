import { describe, expect, it, vi } from 'vitest';
import { createOwnerMenuApi } from './owner-menu';

// Name, Nummer, Kategorie, Allergene und Steuersatz an der Grenze der Web-App: je Antwort ein typisiertes Ergebnis,
// nie ein Wurf. Eine Bestätigung, die nicht mehr zum gespeicherten Stand passt, heißt `confirmation_stale`.
// Erfundene Testdaten.

const ITEM = '11111111-1111-4111-8111-111111111111';
const CATEGORY = '33333333-3333-4333-8333-333333333333';

function reply(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

function apiWith(fetchImpl: typeof fetch) {
  return createOwnerMenuApi(fetchImpl, 1000);
}

describe('changeDetails', () => {
  it('posts name, number and category to the dish and reports the change', async () => {
    const fetchImpl = reply(200, { ok: true, changed: true });
    const body = { name: 'Pizza Neu (erfunden)', item_number: null, category_id: CATEGORY };
    const outcome = await apiWith(fetchImpl).changeDetails(ITEM, body);
    expect(outcome).toEqual({ status: 'ok', changed: true });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/menu/items/${ITEM}/details`);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it('answers item_number_taken for that conflict', async () => {
    const outcome = await apiWith(
      reply(409, { ok: false, error: 'item_number_taken' }),
    ).changeDetails(ITEM, { item_number: '23' });
    expect(outcome).toEqual({ status: 'item_number_taken' });
  });
});

describe('changeLegal', () => {
  const body = {
    tax_rate: 'standard' as const,
    warning: { confirmed: true as const, tax_rate_before: 'reduced' as const },
  };

  it('posts the change with the confirmed warning to the dish', async () => {
    const fetchImpl = reply(200, { ok: true, changed: true });
    const outcome = await apiWith(fetchImpl).changeLegal(ITEM, body);
    expect(outcome).toEqual({ status: 'ok', changed: true });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/menu/items/${ITEM}/legal`);
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it('answers confirmation_stale for that conflict', async () => {
    const outcome = await apiWith(
      reply(409, { ok: false, error: 'confirmation_stale' }),
    ).changeLegal(ITEM, body);
    expect(outcome).toEqual({ status: 'confirmation_stale' });
  });

  it('calls an answer it does not understand unclear', async () => {
    expect(await apiWith(reply(200, { ok: true })).changeLegal(ITEM, body)).toEqual({
      status: 'unclear',
    });
  });
});
