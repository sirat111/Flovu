import { describe, expect, it, vi } from 'vitest';
import type { OwnerOrderView } from '@fluvo/schemas';
import { createOwnerOrderApi } from './owner-order';

// Lese-Ansicht einer Bestellung im Protokoll an der Grenze: nie ein Wurf, die Antwort gegen das Schema geprüft, in der
// Adresse nur die ID. Erfundene Testdaten.

const ORDER_ID = 'bbbbbbbb-0000-4000-8000-000000000002';

const VIEW: OwnerOrderView = {
  order: {
    id: ORDER_ID,
    order_number: '0412',
    order_type: 'pickup',
    status: 'cancelled',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    is_test: false,
    current_revision: 1,
    business_date: '2026-10-16',
    received_at: '2026-10-16T17:02:00.000Z',
    due_at: null,
    confirmed_minutes: null,
    quoted_minutes: null,
    subtotal_cents: 2550,
    total_cents: 2550,
    manual_total: null,
    combo_groups: [],
    positions: [],
    customer: null,
    delivery: null,
    delivery_address_pending: false,
    ended_at: '2026-10-16T17:34:00.000Z',
    reason_code: 'kunde_abgesagt',
  },
  history: {
    entries: [
      {
        step: {
          type: 'order.cancelled',
          occurred_at: '2026-10-16T17:34:00.000Z',
          actor_kind: 'staff',
          reason_code: 'kunde_abgesagt',
        },
        actor: { kind: 'staff', name: 'Jana (erfunden)', role: 'annahme' },
      },
    ],
    omitted: 0,
  },
};

function reply(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

describe('readOrder', () => {
  it('reads the order with only its id in the address', async () => {
    const fetchImpl = reply(200, VIEW);
    const result = await createOwnerOrderApi(fetchImpl, 1000).readOrder(ORDER_ID);
    expect(result).toEqual({ status: 'ok', view: VIEW });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/owner-log/orders/${ORDER_ID}`);
    expect(init?.method).toBe('GET');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.redirect).toBe('error');
  });

  it('calls 404 not found and 401 an expired session', async () => {
    expect(
      await createOwnerOrderApi(reply(404, { error: 'not_found' }), 1000).readOrder(ORDER_ID),
    ).toEqual({ status: 'not_found' });
    expect(
      await createOwnerOrderApi(reply(401, { error: 'unauthenticated' }), 1000).readOrder(ORDER_ID),
    ).toEqual({ status: 'session_expired' });
  });

  it.each([400, 403, 500, 503])('calls %i a failure', async (status) => {
    expect(await createOwnerOrderApi(reply(status, {}), 1000).readOrder(ORDER_ID)).toEqual({
      status: 'failed',
    });
  });

  it('does not take an actor id into the view, should a 200 carry one', async () => {
    const result = await createOwnerOrderApi(
      reply(200, { ...VIEW, actor_id: 'aaaaaaaa-0000-4000-8000-000000000001' }),
      1000,
    ).readOrder(ORDER_ID);
    expect(result).toEqual({ status: 'ok', view: VIEW });
  });

  it('never accepts a 200 with a form it does not know', async () => {
    const result = await createOwnerOrderApi(
      reply(200, { actor_id: 'aaaaaaaa-0000-4000-8000-000000000001' }),
      1000,
    ).readOrder(ORDER_ID);
    expect(result).toEqual({ status: 'failed' });
  });

  it('calls a network error a failure without throwing', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    expect(await createOwnerOrderApi(fetchImpl, 1000).readOrder(ORDER_ID)).toEqual({
      status: 'failed',
    });
  });
});
