import { describe, expect, it, vi } from 'vitest';
import { createOwnerDayApi } from './owner-day';

// Tageszahlen der Inhaber-Übersicht an der Grenze: nie ein Wurf, jede Antwort gegen das Schema geprüft.
// Erfundene Testdaten.

const SUMMARY = {
  business_date: '2026-10-06',
  counts: { orders: 6, open: 2, cancelled: 1, ended_unpaid: 1 },
  completed_total_cents: 4250,
  opening: { open: true, open_until: '23:00' },
  unclosed_earlier: { count: 1, oldest: '2026-10-05' },
  incomplete: { orders: [], truncated: false, unchecked: [] },
};

function reply(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

describe('getDaySummary', () => {
  it('reads the summary of the running business day', async () => {
    const fetchImpl = reply(200, SUMMARY);
    const result = await createOwnerDayApi(fetchImpl, 1000).getDaySummary();
    expect(result).toEqual({ status: 'ok', summary: SUMMARY });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/business-days/today');
    expect(init?.method).toBe('GET');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.redirect).toBe('error');
  });

  it('calls 401 an expired session', async () => {
    const result = await createOwnerDayApi(
      reply(401, { error: 'unauthenticated' }),
      1000,
    ).getDaySummary();
    expect(result).toEqual({ status: 'session_expired' });
  });

  it.each([403, 500, 503])('calls %i a failure', async (status) => {
    const result = await createOwnerDayApi(reply(status, {}), 1000).getDaySummary();
    expect(result).toEqual({ status: 'failed' });
  });

  it('does not take an amount into the summary, should a 200 carry one', async () => {
    const result = await createOwnerDayApi(
      reply(200, { ...SUMMARY, counts: { ...SUMMARY.counts, total_cents: 4200 } }),
      1000,
    ).getDaySummary();
    expect(result).toEqual({ status: 'ok', summary: SUMMARY });
  });

  it('never accepts a 200 with a form it does not know', async () => {
    const result = await createOwnerDayApi(
      reply(200, { ...SUMMARY, counts: 'kaputt', total_cents: 4200 }),
      1000,
    ).getDaySummary();
    expect(result).toEqual({ status: 'failed' });
  });

  it('calls a network error a failure without throwing', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    const result = await createOwnerDayApi(fetchImpl, 1000).getDaySummary();
    expect(result).toEqual({ status: 'failed' });
  });
});
