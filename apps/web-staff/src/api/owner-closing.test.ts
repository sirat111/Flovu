import { describe, expect, it, vi } from 'vitest';
import type { BusinessDayClosingResponse } from '@fluvo/schemas';
import { createOwnerClosingApi } from './owner-closing';

// Tagesabschluss an der Grenze (ohne Geld, ADR 0033): Lesen je Geschäftstag und Abschließen. Nie ein Wurf, jede
// Antwort gegen das Schema geprüft; beim Abschließen ist „unklar“ etwas anderes als eine sichere Ablehnung.
// Erfundene Testdaten.

const CLOSING: BusinessDayClosingResponse = {
  business_date: '2026-10-06',
  is_today: true,
  closed: null,
  open_until: '22:00',
  open_orders: [
    {
      id: '0d0d0d0d-0d0d-4d0d-8d0d-000000000001',
      order_number: '0418',
      order_type: 'delivery',
      received_at: '2026-10-06T19:12:00.000Z',
      contact_name: 'Gast Test (erfunden)',
    },
  ],
  open_orders_truncated: false,
  counts: { orders: 6, open: 1, cancelled: 1, ended_unpaid: 1 },
  completed_total_cents: 4800,
  by_person: [
    { who: { kind: 'staff', name: 'Jana Test (erfunden)' }, cancelled: 1, ended_unpaid: 1 },
  ],
  unclosed_earlier: null,
  incomplete: { orders: [], truncated: false, unchecked: [] },
};

function reply(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

describe('getClosing', () => {
  it('reads the running business day without a date in the address', async () => {
    const fetchImpl = reply(200, CLOSING);
    const result = await createOwnerClosingApi(fetchImpl, 1000).getClosing(null);
    expect(result).toEqual({ status: 'ok', closing: CLOSING });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/business-days/closing');
    expect(init?.method).toBe('GET');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.redirect).toBe('error');
  });

  it('reads an earlier day by its date', async () => {
    const fetchImpl = reply(200, { ...CLOSING, business_date: '2026-10-05', is_today: false });
    await createOwnerClosingApi(fetchImpl, 1000).getClosing('2026-10-05');
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/business-days/closing?date=2026-10-05');
  });

  it('calls 404 a day the server does not have', async () => {
    const result = await createOwnerClosingApi(reply(404, { error: 'not_found' }), 1000).getClosing(
      '2026-10-07',
    );
    expect(result).toEqual({ status: 'not_found' });
  });

  it('calls 401 an expired session', async () => {
    const result = await createOwnerClosingApi(reply(401, {}), 1000).getClosing(null);
    expect(result).toEqual({ status: 'session_expired' });
  });

  it.each([400, 403, 500])('calls %i a failure', async (status) => {
    const result = await createOwnerClosingApi(reply(status, {}), 1000).getClosing(null);
    expect(result).toEqual({ status: 'failed' });
  });

  it('does not take an amount into the result, should a 200 carry one', async () => {
    const result = await createOwnerClosingApi(
      reply(200, { ...CLOSING, total_cents: 4200 }),
      1000,
    ).getClosing(null);
    expect(result).toEqual({ status: 'ok', closing: CLOSING });
  });

  it('calls a network error a failure without throwing', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    const result = await createOwnerClosingApi(fetchImpl, 1000).getClosing(null);
    expect(result).toEqual({ status: 'failed' });
  });
});

describe('closeDay', () => {
  const OK = {
    ok: true,
    business_date: '2026-10-06',
    closing_id: '0e0e0e0e-0e0e-4e0e-8e0e-000000000001',
    changed: true,
  };

  it('posts only the business date and reports the closing', async () => {
    const fetchImpl = reply(200, OK);
    const result = await createOwnerClosingApi(fetchImpl, 1000).closeDay('2026-10-06');
    expect(result).toEqual({ status: 'closed', changed: true });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/business-days/close');
    expect(init?.method).toBe('POST');
    expect(init?.redirect).toBe('error');
    expect(init?.body).toBe(JSON.stringify({ business_date: '2026-10-06' }));
  });

  it('says honestly when the day was closed already', async () => {
    const result = await createOwnerClosingApi(
      reply(200, { ...OK, changed: false }),
      1000,
    ).closeDay('2026-10-06');
    expect(result).toEqual({ status: 'closed', changed: false });
  });

  it('names how many orders the core still found open', async () => {
    const result = await createOwnerClosingApi(
      reply(409, {
        ok: false,
        error: 'day_not_closable',
        open_due_orders: [
          '0d0d0d0d-0d0d-4d0d-8d0d-000000000001',
          '0d0d0d0d-0d0d-4d0d-8d0d-000000000002',
        ],
      }),
      1000,
    ).closeDay('2026-10-06');
    expect(result).toEqual({ status: 'not_closable', openCount: 2 });
  });

  it('calls 403 forbidden and 400 rejected: nothing was changed', async () => {
    expect(
      await createOwnerClosingApi(reply(403, { error: 'forbidden' }), 1000).closeDay('2026-10-06'),
    ).toEqual({ status: 'forbidden' });
    expect(
      await createOwnerClosingApi(
        reply(400, { error: 'invalid_input', issues: [] }),
        1000,
      ).closeDay('2026-10-06'),
    ).toEqual({ status: 'rejected' });
  });

  it('calls 401 an expired session', async () => {
    expect(await createOwnerClosingApi(reply(401, {}), 1000).closeDay('2026-10-06')).toEqual({
      status: 'session_expired',
    });
  });

  it('calls a server error, an unknown answer and a lost connection unclear', async () => {
    const lost = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    for (const fetchImpl of [reply(500, {}), reply(200, { ok: true }), reply(409, {}), lost]) {
      expect(await createOwnerClosingApi(fetchImpl, 1000).closeDay('2026-10-06')).toEqual({
        status: 'unclear',
      });
    }
  });
});

describe('reopenDay', () => {
  const CLOSING_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000001';
  const OK = {
    ok: true,
    business_date: '2026-10-06',
    closing_id: CLOSING_ID,
    reopening_id: '0e0e0e0e-0e0e-4e0e-8e0e-000000000002',
    changed: true,
    day_open: true,
  };
  const reopen = (fetchImpl: typeof fetch) =>
    createOwnerClosingApi(fetchImpl, 1000).reopenDay(CLOSING_ID, 'closed_by_mistake');

  it('posts only which closing and why, and reports the day open', async () => {
    const fetchImpl = reply(200, OK);
    expect(await reopen(fetchImpl)).toEqual({ status: 'reopened', dayOpen: true });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/business-days/reopen');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.redirect).toBe('error');
    expect(init?.body).toBe(
      JSON.stringify({ closing_id: CLOSING_ID, reason: 'closed_by_mistake' }),
    );
  });

  it('says so when the day has been closed again in the meantime', async () => {
    expect(await reopen(reply(200, { ...OK, changed: false, day_open: false }))).toEqual({
      status: 'reopened',
      dayOpen: false,
    });
  });

  it('tells a day that is over from every other refusal', async () => {
    expect(await reopen(reply(409, { ok: false, error: 'not_current_day' }))).toEqual({
      status: 'day_over',
    });
  });

  it('calls 403 forbidden, 400 and 404 rejected: nothing was changed', async () => {
    expect(await reopen(reply(403, { error: 'forbidden' }))).toEqual({ status: 'forbidden' });
    expect(await reopen(reply(400, { error: 'invalid_input', issues: [] }))).toEqual({
      status: 'rejected',
    });
    expect(await reopen(reply(404, { ok: false, error: 'not_found' }))).toEqual({
      status: 'rejected',
    });
  });

  it('calls 401 an expired session', async () => {
    expect(await reopen(reply(401, {}))).toEqual({ status: 'session_expired' });
  });

  it('calls a server error, an unknown answer and a lost connection unclear', async () => {
    const lost = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    const { day_open: _missing, ...withoutState } = OK;
    for (const fetchImpl of [
      reply(500, {}),
      reply(200, withoutState),
      reply(409, {}),
      reply(409, OK),
      lost,
    ]) {
      expect(await reopen(fetchImpl)).toEqual({ status: 'unclear' });
    }
  });
});
