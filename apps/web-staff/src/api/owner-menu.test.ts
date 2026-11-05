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
