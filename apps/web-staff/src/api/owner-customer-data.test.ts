import { describe, expect, it, vi } from 'vitest';
import { clientRouteOf } from '../error-report/client-error-report';
import { createOwnerCustomerDataApi } from './owner-customer-data';

// Auskunft und Löschung des Inhabers an der Grenze: nie ein Wurf, jede Antwort gegen das Schema geprüft, Ausgang
// typisiert. Rufnummer und Bestellnummer stehen nur im Body, nie in der Adresse. Erfundene Testdaten.

const ORDER = '0c0c0c0c-0c0c-4c0c-8c0c-000000000001';
const PHONE = '+49 30 23125 017';

const REPORT = {
  customer: {
    phone_display: PHONE,
    name: 'Testkunde A (erfunden)',
    street: 'Musterstraße (erfunden)',
    house_number: '12',
    postal_code: '99901',
    city_district: null,
    floor: null,
    created_at: '2026-03-14T18:00:00.000Z',
    last_order_at: '2026-10-16T17:02:00.000Z',
  },
  orders: [
    {
      order_id: ORDER,
      order_number: '415',
      created_at: '2026-10-16T17:02:00.000Z',
      order_type: 'delivery',
      contact_name: 'Testkunde A (erfunden)',
      contact_phone: PHONE,
      delivery_street: 'Musterstraße (erfunden)',
      delivery_house_number: '12',
      delivery_postal_code: '99901',
      delivery_city_district: null,
      delivery_floor: null,
      note: null,
      end_reason_note: null,
      position_notes: [],
    },
  ],
};

function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers })),
  );
}

function sent(fetchImpl: ReturnType<typeof reply>) {
  const [url, init] = fetchImpl.mock.calls[0] ?? [];
  return { url, init, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined };
}

describe('owner customer data search', () => {
  it('sends the number only in the POST body and returns the checked report', async () => {
    const fetchImpl = reply(200, REPORT);
    const result = await createOwnerCustomerDataApi(fetchImpl, 1000).search({
      by: 'phone',
      phone: PHONE,
    });
    expect(result).toEqual({ status: 'ok', report: REPORT });
    const { url, init, body } = sent(fetchImpl);
    expect(url).toBe('/api/privacy/search');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.redirect).toBe('error');
    expect(body).toEqual({ by: 'phone', phone: PHONE });
    expect(String(url)).not.toContain('23125');
  });

  it('sends an order number the same way', async () => {
    const fetchImpl = reply(200, { customer: null, orders: [] });
    const result = await createOwnerCustomerDataApi(fetchImpl, 1000).search({
      by: 'order_number',
      order_number: '0415',
    });
    expect(result).toEqual({ status: 'ok', report: { customer: null, orders: [] } });
    expect(sent(fetchImpl).body).toEqual({ by: 'order_number', order_number: '0415' });
  });

  it('types every other answer and never throws', async () => {
    const cases: [ReturnType<typeof reply>, unknown][] = [
      [reply(401, { error: 'unauthorized' }), { status: 'session_expired' }],
      [reply(403, { error: 'forbidden' }), { status: 'forbidden' }],
      [
        reply(429, { error: 'too_many_requests' }, { 'retry-after': '42' }),
        { status: 'rate_limited', retryAfterSeconds: 42 },
      ],
      [reply(400, { error: 'invalid_input', issues: [] }), { status: 'invalid' }],
      [reply(500, { error: 'internal' }), { status: 'failed' }],
      // Gerichte oder Beträge gehören nicht in den Bericht: Trägt eine Antwort sie, kommen sie nicht an.
      [reply(200, { ...REPORT, total_cents: 1200 }), { status: 'ok', report: REPORT }],
      [reply(200, { ...REPORT, orders: 'kaputt' }), { status: 'failed' }],
      [vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline'))), { status: 'failed' }],
    ];
    for (const [fetchImpl, expected] of cases) {
      const result = await createOwnerCustomerDataApi(fetchImpl, 1000).search({
        by: 'phone',
        phone: PHONE,
      });
      expect(result).toEqual(expected);
    }
  });
});

describe('owner customer data erase', () => {
  it('erases with the scope in the body and returns the counts', async () => {
    const fetchImpl = reply(200, { ok: true, customer_entries: 1, orders: 3 });
    const result = await createOwnerCustomerDataApi(fetchImpl, 1000).erase({
      scope: 'all_by_phone',
      phone: PHONE,
    });
    expect(result).toEqual({ status: 'ok', customerEntries: 1, orders: 3, callbackTickets: 0 });
    const { url, init, body } = sent(fetchImpl);
    expect(url).toBe('/api/privacy/erase');
    expect(init?.method).toBe('POST');
    expect(body).toEqual({ scope: 'all_by_phone', phone: PHONE });
  });

  it('returns how many callback tickets were erased', async () => {
    const fetchImpl = reply(200, { ok: true, customer_entries: 0, orders: 0, callback_tickets: 2 });
    const result = await createOwnerCustomerDataApi(fetchImpl, 1000).erase({
      scope: 'all_by_phone',
      phone: PHONE,
    });
    expect(result).toEqual({ status: 'ok', customerEntries: 0, orders: 0, callbackTickets: 2 });
  });

  it('erases one order by its id', async () => {
    const fetchImpl = reply(200, { ok: true, customer_entries: 0, orders: 1 });
    await createOwnerCustomerDataApi(fetchImpl, 1000).erase({ scope: 'order', order_id: ORDER });
    expect(sent(fetchImpl).body).toEqual({ scope: 'order', order_id: ORDER });
  });

  it('types refusals; an unclear outcome is unclear, never a success', async () => {
    const cases: [ReturnType<typeof reply>, unknown][] = [
      [reply(404, { error: 'not_found' }), { status: 'not_found' }],
      [reply(409, { error: 'order_open' }), { status: 'order_open' }],
      [reply(401, { error: 'unauthorized' }), { status: 'session_expired' }],
      [reply(403, { error: 'forbidden' }), { status: 'forbidden' }],
      [
        reply(429, { error: 'too_many_requests' }, { 'retry-after': '7' }),
        { status: 'rate_limited', retryAfterSeconds: 7 },
      ],
      [reply(400, { error: 'invalid_input', issues: [] }), { status: 'invalid' }],
      [reply(409, { error: 'something_else' }), { status: 'unclear' }],
      [reply(500, { error: 'internal' }), { status: 'unclear' }],
      // Nur die eigene Antwort sagt sicher, dass nichts gelöscht ist; ein 503 von davor nicht.
      [reply(503, { error: 'busy' }, { 'retry-after': '2' }), { status: 'busy' }],
      [reply(503, { error: 'unavailable' }), { status: 'unclear' }],
      [reply(503, 'Bad gateway'), { status: 'unclear' }],
      [reply(200, { ok: true }), { status: 'unclear' }],
      [vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline'))), { status: 'unclear' }],
    ];
    for (const [fetchImpl, expected] of cases) {
      const result = await createOwnerCustomerDataApi(fetchImpl, 1000).erase({
        scope: 'customer_entry',
        phone: PHONE,
      });
      expect(result).toEqual(expected);
    }
  });
});

describe('route patterns', () => {
  it('reports both paths under their own pattern, not as unmatched', () => {
    expect(clientRouteOf('/api/privacy/search')).toBe('/api/privacy/search');
    expect(clientRouteOf('/api/privacy/erase')).toBe('/api/privacy/erase');
  });
});
