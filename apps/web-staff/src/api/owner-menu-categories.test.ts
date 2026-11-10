import { describe, expect, it, vi } from 'vitest';
import { createOwnerMenuApi } from './owner-menu';

// Schreibwege der Kategorien an der Grenze: nie ein Wurf, je Antwort ein typisiertes Ergebnis; was kein sicheres Ja
// oder Nein ist, heißt `unclear`. Erfundene Testdaten.

const CATEGORY = '44444444-4444-4444-8444-444444444444';

function reply(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

function apiWith(fetchImpl: typeof fetch) {
  return createOwnerMenuApi(fetchImpl, 1000);
}

describe('createCategory', () => {
  const body = { name: 'Dessert', idempotency_key: 'cat-1' };

  it('posts the name with its key and returns the new id', async () => {
    const fetchImpl = reply(201, { ok: true, categoryId: CATEGORY });
    expect(await apiWith(fetchImpl).createCategory(body)).toEqual({
      status: 'ok',
      categoryId: CATEGORY,
    });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/menu/categories');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it('answers name_taken for that conflict and unclear for an answer it does not understand', async () => {
    expect(
      await apiWith(reply(409, { ok: false, error: 'name_taken' })).createCategory(body),
    ).toEqual({ status: 'name_taken' });
    expect(await apiWith(reply(201, { ok: true })).createCategory(body)).toEqual({
      status: 'unclear',
    });
    expect(await apiWith(reply(500, {})).createCategory(body)).toEqual({ status: 'unclear' });
  });
});

describe('category commands', () => {
  it.each([
    ['renameCategory', 'name', { name: 'Nachtisch' }],
    ['moveCategory', 'position', { position: 0 }],
    ['removeCategory', 'archive', {}],
  ] as const)('%s posts to /menu/categories/:id/%s', async (method, way, body) => {
    const fetchImpl = reply(200, { ok: true, changed: true });
    const api = apiWith(fetchImpl);
    const outcome =
      method === 'renameCategory'
        ? await api.renameCategory(CATEGORY, 'Nachtisch')
        : method === 'moveCategory'
          ? await api.moveCategory(CATEGORY, 0)
          : await api.removeCategory(CATEGORY);
    expect(outcome).toEqual({ status: 'ok', changed: true });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/menu/categories/${CATEGORY}/${way}`);
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it('answers category_not_empty when a dish still hangs on it', async () => {
    expect(
      await apiWith(reply(409, { ok: false, error: 'category_not_empty' })).removeCategory(
        CATEGORY,
      ),
    ).toEqual({ status: 'category_not_empty' });
  });

  it('answers not_found, forbidden and session_expired by status', async () => {
    const api = (status: number) => apiWith(reply(status, { error: 'x' }));
    expect(await api(404).moveCategory(CATEGORY, 2)).toEqual({ status: 'not_found' });
    expect(await api(403).renameCategory(CATEGORY, 'X')).toEqual({ status: 'forbidden' });
    expect(await api(401).removeCategory(CATEGORY)).toEqual({ status: 'session_expired' });
  });
});
