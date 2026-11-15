import { describe, expect, it, vi } from 'vitest';
import { createOwnerDayApi } from './owner-day';

// „Gesehen“ an einem Hinweis auf unvollständig gespeicherte, beendete Bestellungen an der Grenze: Der Body trägt nur
// die Bestell-IDs, die Antwort wird gegen das Schema geprüft, nichts wird geworfen. Was der Server sicher abgelehnt
// hat, heißt `rejected` (nichts wurde geschrieben); alles, dessen Ausgang offen ist, `unclear` — die Übersicht lädt
// dann neu und zeigt den echten Stand. Erfundene IDs.

const ID_1 = '0d0d0d0d-0d0d-4d0d-8d0d-000000000397';
const ID_2 = '0d0d0d0d-0d0d-4d0d-8d0d-000000000398';

function reply(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

describe('reviewIncompleteOrders', () => {
  it('posts only the order IDs and reports the change', async () => {
    const fetchImpl = reply(200, { ok: true, changed: true });

    const result = await createOwnerDayApi(fetchImpl, 1000).reviewIncompleteOrders([ID_1, ID_2]);

    expect(result).toEqual({ status: 'reviewed', changed: true });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/incomplete-orders/review');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.redirect).toBe('error');
    expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual({ order_ids: [ID_1, ID_2] });
  });

  it('says honestly when another device was quicker', async () => {
    const result = await createOwnerDayApi(
      reply(200, { ok: true, changed: false }),
      1000,
    ).reviewIncompleteOrders([ID_1]);
    expect(result).toEqual({ status: 'reviewed', changed: false });
  });

  it('calls 401 an expired session and 403 forbidden', async () => {
    expect(
      await createOwnerDayApi(
        reply(401, { error: 'unauthenticated' }),
        1000,
      ).reviewIncompleteOrders([ID_1]),
    ).toEqual({ status: 'session_expired' });
    expect(
      await createOwnerDayApi(reply(403, { error: 'forbidden' }), 1000).reviewIncompleteOrders([
        ID_1,
      ]),
    ).toEqual({ status: 'forbidden' });
  });

  it.each([
    [400, { error: 'invalid_input', issues: [] }],
    [404, { error: 'not_found' }],
    [409, { ok: false, error: 'still_open' }],
    [409, { ok: false, error: 'not_incomplete' }],
  ])('calls %i a sure refusal: nothing was written', async (status, body) => {
    const result = await createOwnerDayApi(reply(status, body), 1000).reviewIncompleteOrders([
      ID_1,
    ]);
    expect(result).toEqual({ status: 'rejected' });
  });

  it('calls a server error, an unknown answer and a lost connection unclear, without throwing', async () => {
    const answers = [
      reply(500, { error: 'internal_error' }),
      reply(200, { ok: true, changed: true, count: 1 }),
      reply(409, { ok: false, error: 'gone' }),
      vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline'))),
    ];
    for (const fetchImpl of answers) {
      const result = await createOwnerDayApi(fetchImpl, 1000).reviewIncompleteOrders([ID_1]);
      expect(result).toEqual({ status: 'unclear' });
    }
  });
});
