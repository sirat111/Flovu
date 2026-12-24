import { describe, expect, it, vi } from 'vitest';
import { RESPONSE } from '../outage/fixtures.test-support';
import { createOrdersApi } from './orders';

// Leseweg des Stands für den Internetausfall: same-origin GET, Antwort strikt geprüft, je Ausgang ein
// typisiertes Ergebnis, nichts wird geworfen. In der Adresse steht nur der feste Pfad. Erfundene Testdaten.

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('getOutageOrders', () => {
  it('reads the fixed path with the same-origin cookie', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, RESPONSE));

    const result = await createOrdersApi(fetchImpl).getOutageOrders();

    expect(result).toEqual({ status: 'ok', outage: RESPONSE });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/orders/outage-snapshot');
    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('does not take a name into the stand, should an answer carry one', async () => {
    const carrying = {
      ...RESPONSE,
      orders: RESPONSE.orders.map((order) => ({ ...order, contact_name: 'Erika (erfunden)' })),
    };

    const result = await createOrdersApi(async () => jsonResponse(200, carrying)).getOutageOrders();

    expect(result).toEqual({ status: 'ok', outage: RESPONSE });
  });

  it.each([
    [401, 'session_expired'],
    [429, 'throttled'],
    [400, 'bad_request'],
    [403, 'error'],
    [500, 'error'],
  ] as const)('maps %i to %s', async (code, status) => {
    const result = await createOrdersApi(async () => jsonResponse(code, {})).getOutageOrders();

    expect(result).toEqual({ status });
  });

  it('answers network when the request fails', async () => {
    const result = await createOrdersApi(() =>
      Promise.reject(new TypeError('offline')),
    ).getOutageOrders();

    expect(result).toEqual({ status: 'network' });
  });
});
