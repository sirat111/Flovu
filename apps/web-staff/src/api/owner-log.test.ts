import { describe, expect, it, vi } from 'vitest';
import { createOwnerLogApi } from './owner-log';

// Protokoll des Inhabers an der Grenze: nie ein Wurf, jede Antwort gegen das Schema geprüft, Filter und Weiterblättern
// nur in der Query. Erfundene Testdaten.

const ENTRY = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  at: '2026-10-16T17:12:00.000Z',
  area: 'menu',
  actor: { kind: 'staff', name: 'Jana (erfunden)', role: 'annahme' },
  warning_confirmed: false,
  change: { type: 'menu_item.availability_changed', item: 'Cola 0,33 l', available: false },
};
const NEXT = { at: '2026-10-16T17:12:00.123456Z', id: 'aaaaaaaa-0000-4000-8000-000000000002' };
const PAGE = { entries: [ENTRY], next: NEXT };

function reply(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

describe('readLog', () => {
  it('reads a page of the whole log', async () => {
    const fetchImpl = reply(200, PAGE);
    const result = await createOwnerLogApi(fetchImpl, 1000).readLog({});
    expect(result).toEqual({ status: 'ok', page: PAGE });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/owner-log');
    expect(init?.method).toBe('GET');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.redirect).toBe('error');
  });

  it('puts area, role, page size and cursor into the query', async () => {
    const fetchImpl = reply(200, { entries: [], next: null });
    await createOwnerLogApi(fetchImpl, 1000).readLog({
      area: 'people',
      role: 'annahme',
      limit: 3,
      before: NEXT,
    });
    const [url] = fetchImpl.mock.calls[0] ?? [];
    expect(typeof url).toBe('string');
    const query = new URL(String(url), 'https://fluvo.invalid').searchParams;
    expect(Object.fromEntries(query)).toEqual({
      area: 'people',
      role: 'annahme',
      limit: '3',
      before_at: NEXT.at,
      before_id: NEXT.id,
    });
  });

  it('asks for what the operator did, also page by page', async () => {
    const fetchImpl = reply(200, { entries: [], next: null });
    await createOwnerLogApi(fetchImpl, 1000).readLog({ actor: 'operator', before: NEXT });
    const [url] = fetchImpl.mock.calls[0] ?? [];
    const query = new URL(String(url), 'https://fluvo.invalid').searchParams;
    expect(Object.fromEntries(query)).toEqual({
      actor: 'operator',
      before_at: NEXT.at,
      before_id: NEXT.id,
    });
  });

  it('calls 401 an expired session', async () => {
    const result = await createOwnerLogApi(reply(401, { error: 'unauthenticated' }), 1000).readLog(
      {},
    );
    expect(result).toEqual({ status: 'session_expired' });
  });

  it.each([400, 403, 500, 503])('calls %i a failure', async (status) => {
    const result = await createOwnerLogApi(reply(status, {}), 1000).readLog({});
    expect(result).toEqual({ status: 'failed' });
  });

  it('does not take a phone number into the log, should an entry carry one', async () => {
    const result = await createOwnerLogApi(
      reply(200, { entries: [{ ...ENTRY, contact_phone: '+49 30 23125 001' }], next: null }),
      1000,
    ).readLog({});
    expect(result).toEqual({ status: 'ok', page: { entries: [ENTRY], next: null } });
  });

  it('never accepts a 200 with a form it does not know', async () => {
    const result = await createOwnerLogApi(
      reply(200, { entries: 'kaputt', next: null, contact_phone: '+49 30 23125 001' }),
      1000,
    ).readLog({});
    expect(result).toEqual({ status: 'failed' });
  });

  it('calls a network error a failure without throwing', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    const result = await createOwnerLogApi(fetchImpl, 1000).readLog({});
    expect(result).toEqual({ status: 'failed' });
  });
});
