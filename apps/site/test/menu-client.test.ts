import { describe, expect, it } from 'vitest';
import { fetchPublicMenu, type MenuClientDeps } from '../src/lib/menu-client.js';
import { TEST_MENU } from './fixtures/menu.js';

// Die Website holt die Karte per `fetch` vom öffentlichen Leseweg der API (ADR 0078 Punkt 2 und 5) und glaubt der
// Antwort erst nach `PublicMenuSchema`. Jede Störung wird ein fester Befund ohne Teile der Antwort; daraus macht die
// Seite die neutrale Fehlseite. Eine Antwort ohne die Felder für eine Bestellung (ADR 0081 Punkt 4) gilt als ungültig.
// Das `fetch` wird hereingereicht, es gibt kein Netz.

const HOST = 'beispiel-test.localhost';
const API = new URL('http://api.test.invalid:3000');

interface Call {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

function fakeFetch(respond: (call: Call) => Promise<Response>): {
  readonly fetch: typeof fetch;
  readonly calls: Call[];
} {
  const calls: Call[] = [];
  const fn: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const call = { url, init };
    calls.push(call);
    return respond(call);
  };
  return { fetch: fn, calls };
}

function deps(fetchFn: typeof fetch, overrides: Partial<MenuClientDeps> = {}): MenuClientDeps {
  return { fetch: fetchFn, apiBaseUrl: API, timeoutMs: 3000, ...overrides };
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

describe('fetchPublicMenu', () => {
  it('asks the public read path for the host and returns the checked menu', async () => {
    const api = fakeFetch(async () => json(TEST_MENU));
    const result = await fetchPublicMenu(HOST, deps(api.fetch));
    expect(result).toEqual({ kind: 'menu', menu: TEST_MENU });
    expect(api.calls).toHaveLength(1);
    const url = new URL(api.calls[0]?.url ?? '');
    expect(url.origin).toBe(API.origin);
    expect(url.pathname).toBe('/api/public/menu');
    expect([...url.searchParams.keys()]).toEqual(['host']);
    expect(url.searchParams.get('host')).toBe(HOST);
  });

  it('does not cache, follow redirects or send credentials', async () => {
    const api = fakeFetch(async () => json(TEST_MENU));
    await fetchPublicMenu(HOST, deps(api.fetch));
    const init = api.calls[0]?.init;
    expect(init?.method ?? 'GET').toBe('GET');
    expect(init?.cache).toBe('no-store');
    expect(init?.redirect).toBe('error');
    expect(init?.credentials).toBe('omit');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('reports an unknown host as not found', async () => {
    const api = fakeFetch(async () => json({ error: 'not_found' }, 404));
    expect(await fetchPublicMenu(HOST, deps(api.fetch))).toEqual({ kind: 'not_found' });
  });

  it.each([500, 503, 429, 403, 201])('reports status %i as unavailable', async (status) => {
    const api = fakeFetch(async () => json(TEST_MENU, status));
    expect(await fetchPublicMenu(HOST, deps(api.fetch))).toEqual({
      kind: 'unavailable',
      reason: 'upstream_status',
    });
  });

  it('reports a network error as unavailable', async () => {
    const api = fakeFetch(async () => {
      throw new TypeError('fetch failed');
    });
    expect(await fetchPublicMenu(HOST, deps(api.fetch))).toEqual({
      kind: 'unavailable',
      reason: 'network',
    });
  });

  it('reports a timeout as its own reason', async () => {
    // Das Signal ist schon abgelaufen; das Ersatz-`fetch` bricht ab, wie ein echtes es täte. Keine Wartezeit.
    const expired = AbortSignal.abort(new DOMException('timed out', 'TimeoutError'));
    const api = fakeFetch(async (call) => {
      const signal = call.init?.signal;
      if (signal?.aborted === true) throw signal.reason;
      return json(TEST_MENU);
    });
    const result = await fetchPublicMenu(
      HOST,
      deps(api.fetch, { createTimeoutSignal: () => expired }),
    );
    expect(result).toEqual({ kind: 'unavailable', reason: 'timeout' });
  });

  it('hands the configured timeout to the signal', async () => {
    const seen: number[] = [];
    const api = fakeFetch(async () => json(TEST_MENU));
    await fetchPublicMenu(
      HOST,
      deps(api.fetch, {
        timeoutMs: 1234,
        createTimeoutSignal: (ms) => {
          seen.push(ms);
          return new AbortController().signal;
        },
      }),
    );
    expect(seen).toEqual([1234]);
  });

  it('reports a body that is not JSON as unavailable', async () => {
    const api = fakeFetch(
      async () =>
        new Response('<html>Wartung</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    );
    expect(await fetchPublicMenu(HOST, deps(api.fetch))).toEqual({
      kind: 'unavailable',
      reason: 'invalid_body',
    });
  });

  it('reports a body larger than the limit as unavailable without parsing it', async () => {
    const api = fakeFetch(async () => new Response('x'.repeat(2_000_001), { status: 200 }));
    expect(await fetchPublicMenu(HOST, deps(api.fetch))).toEqual({
      kind: 'unavailable',
      reason: 'invalid_body',
    });
  });

  it.each([
    ['an internal field', { ...TEST_MENU, tenant_id: '77777777-7777-4777-8777-000000000099' }],
    ['a price that is not whole cents', priceChangedTo(7.5)],
    ['a negative price', priceChangedTo(-100)],
    ['an unknown allergen', allergensChangedTo(['erfunden'])],
    ['no categories field', {}],
    ['a list instead of an object', [TEST_MENU]],
    ['the form before ids, delivery areas, opening state and time zone', formBeforeOrdering()],
  ])('reports a menu with %s as unavailable and returns nothing of it', async (_case, body) => {
    const api = fakeFetch(async () => json(body));
    expect(await fetchPublicMenu(HOST, deps(api.fetch))).toEqual({
      kind: 'unavailable',
      reason: 'invalid_menu',
    });
  });
});

function priceChangedTo(price: number): unknown {
  const copy = structuredClone(TEST_MENU);
  const variant = copy.categories[0]?.items[0]?.variants[0];
  if (variant !== undefined) variant.price_cents = price;
  return copy;
}

// Die Karte, wie sie vor den Bestell-Feldern aussah: ohne Kennungen ausser an den Groessen, ohne Liefergebiete,
// Oeffnungszustand und Zeitzone.
function formBeforeOrdering(): unknown {
  return {
    categories: TEST_MENU.categories.map((category) => ({
      name: category.name,
      items: category.items.map(({ id: _item, options, choice_groups, ...item }) => ({
        ...item,
        options: options.map(({ id: _option, ...option }) => option),
        choice_groups: choice_groups.map(({ id: _group, choices, ...group }) => ({
          ...group,
          choices: choices.map(({ id: _choice, ...choice }) => choice),
        })),
      })),
    })),
  };
}

function allergensChangedTo(allergens: string[]): unknown {
  const copy = structuredClone(TEST_MENU);
  const item = copy.categories[0]?.items[0];
  if (item !== undefined) item.allergens = allergens;
  return copy;
}
