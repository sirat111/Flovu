import { describe, expect, it, vi } from 'vitest';
import { createOwnerHoursApi } from './owner-hours';

// Öffnungszeiten des Inhabers an der Grenze: nie ein Wurf, je Antwort ein typisiertes Ergebnis. Die Warnung mit
// den betroffenen Vorbestellungen, die Probleme je Fenster und die Überschneidung zweier Ausnahmen kommen als
// eigene Ausgänge an. Was kein sicheres Ja oder Nein ist, heißt `unclear`. Erfundene Testdaten.

const CLOSURE = '66666666-6666-4666-8666-666666666661';
const WINDOW = '77777777-7777-4777-8777-777777777771';
const ORDER = '55555555-5555-4555-8555-555555555551';

const READ = {
  business_day_cutoff: '04:00',
  week: Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    windows: weekday === 2 ? [{ id: WINDOW, open: '17:00', close: '22:00' }] : [],
  })),
  closures: [],
};

const AFFECTED = {
  ok: false,
  error: 'preorders_affected',
  orders: [
    {
      id: ORDER,
      order_number: '422',
      requested_time: '2026-10-20T16:30:00.000Z',
      order_type: 'pickup',
      total_cents: 990,
      contact_name: null,
    },
  ],
};

function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers })),
  );
}

function apiWith(fetchImpl: typeof fetch) {
  return createOwnerHoursApi(fetchImpl, 1000);
}

describe('getHours', () => {
  it('reads week and closures of the own restaurant', async () => {
    const fetchImpl = reply(200, READ);
    expect(await apiWith(fetchImpl).getHours()).toEqual({ status: 'ok', hours: READ });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/opening-hours');
    expect(init?.method).toBe('GET');
  });

  it.each([
    [401, { error: 'unauthorized' }, 'session_expired'],
    [500, { error: 'x' }, 'failed'],
    [200, { week: 'kaputt' }, 'failed'],
  ])('maps %i to %s', async (status, body, expected) => {
    expect(await apiWith(reply(status, body)).getHours()).toEqual({ status: expected });
  });
});

describe('setDay', () => {
  it('posts the windows of one weekday', async () => {
    const fetchImpl = reply(200, { ok: true, changed: true });
    const body = { windows: [{ open: '17:00', close: '01:00' }] };
    expect(await apiWith(fetchImpl).setDay(6, body)).toEqual({ status: 'ok', changed: true });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/opening-hours/6');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it('hands over the affected preorders', async () => {
    expect(await apiWith(reply(409, AFFECTED)).setDay(2, { windows: [] })).toEqual({
      status: 'preorders_affected',
      orders: AFFECTED.orders,
    });
  });

  it('hands over the problem per window', async () => {
    const outcome = await apiWith(
      reply(409, {
        ok: false,
        error: 'invalid_windows',
        windows: [{ index: 1, problem: 'overlap' }],
      }),
    ).setDay(2, { windows: [] });
    expect(outcome).toEqual({
      status: 'invalid_windows',
      windows: [{ index: 1, problem: 'overlap' }],
    });
  });

  it.each([
    [400, { error: 'invalid_input' }, { status: 'invalid' }],
    [401, { error: 'unauthorized' }, { status: 'session_expired' }],
    [403, { error: 'forbidden' }, { status: 'forbidden' }],
    [409, { error: 'kaputt' }, { status: 'unclear' }],
    [502, { error: 'x' }, { status: 'unclear' }],
    [200, { ok: 'ja' }, { status: 'unclear' }],
  ])('maps %i to an outcome', async (status, body, expected) => {
    expect(await apiWith(reply(status, body)).setDay(1, { windows: [] })).toEqual(expected);
  });

  it('reads the wait time of the throttle', async () => {
    const outcome = await apiWith(
      reply(429, { error: 'rate_limited' }, { 'retry-after': '12' }),
    ).setDay(1, { windows: [] });
    expect(outcome).toEqual({ status: 'rate_limited', retryAfterSeconds: 12 });
  });

  it('says unclear when the network fails', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    expect(await apiWith(fetchImpl).setDay(1, { windows: [] })).toEqual({ status: 'unclear' });
  });
});

describe('closures', () => {
  it('enters a closure and returns its id', async () => {
    const fetchImpl = reply(201, { ok: true, closureId: CLOSURE });
    const body = { kind: 'feiertag', date_from: '2026-12-24', date_to: '2026-12-24' } as const;
    expect(await apiWith(fetchImpl).addClosure(body)).toEqual({
      status: 'ok',
      closureId: CLOSURE,
    });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/closures');
  });

  it('names an overlapping closure and a day in the past', async () => {
    const body = { kind: 'ruhetag', date_from: '2026-12-24', date_to: '2026-12-24' } as const;
    expect(
      await apiWith(
        reply(409, { ok: false, error: 'closure_overlap', closure_id: CLOSURE }),
      ).addClosure(body),
    ).toEqual({ status: 'closure_overlap', closureId: CLOSURE });
    expect(await apiWith(reply(409, { ok: false, error: 'in_past' })).addClosure(body)).toEqual({
      status: 'in_past',
    });
  });

  it('removes a closure with the confirmed preorders', async () => {
    const fetchImpl = reply(200, { ok: true, changed: true });
    expect(
      await apiWith(fetchImpl).removeClosure(CLOSURE, { confirmed_order_ids: [ORDER] }),
    ).toEqual({ status: 'ok', changed: true });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`/api/closures/${CLOSURE}/remove`);
    expect(JSON.parse(String(init?.body))).toEqual({ confirmed_order_ids: [ORDER] });
  });

  it('maps 404 to not_found', async () => {
    expect(await apiWith(reply(404, { error: 'not_found' })).removeClosure(CLOSURE, {})).toEqual({
      status: 'not_found',
    });
  });
});

// Ein neuerer Server darf in einer Ablehnung Felder schicken, die diese Fassung nicht kennt (ADR 0025, Nachtrag).
// Welche Ablehnung es ist, entscheiden weiter nur die bekannten Felder.
describe('rejections with a field this version does not know', () => {
  const closure = { kind: 'ruhetag', date_from: '2026-12-24', date_to: '2026-12-24' } as const;
  const windows = {
    ok: false,
    error: 'invalid_windows',
    windows: [{ index: 1, problem: 'overlap' }],
  };

  it('still hands over the affected preorders', async () => {
    const body = { ...AFFECTED, added: 1, orders: [{ ...AFFECTED.orders[0], added: 2 }] };
    expect(await apiWith(reply(409, body)).setDay(2, { windows: [] })).toEqual({
      status: 'preorders_affected',
      orders: AFFECTED.orders,
    });
  });

  it('still hands over the problem per window', async () => {
    const body = { ...windows, added: 1, windows: [{ index: 1, problem: 'overlap', added: 2 }] };
    expect(await apiWith(reply(409, body)).setDay(2, { windows: [] })).toEqual({
      status: 'invalid_windows',
      windows: windows.windows,
    });
  });

  it('still names an overlapping closure and a day in the past', async () => {
    const overlap = { ok: false, error: 'closure_overlap', closure_id: CLOSURE, added: 1 };
    expect(await apiWith(reply(409, overlap)).addClosure(closure)).toEqual({
      status: 'closure_overlap',
      closureId: CLOSURE,
    });
    expect(
      await apiWith(reply(409, { ok: false, error: 'in_past', added: 1 })).addClosure(closure),
    ).toEqual({ status: 'in_past' });
  });

  it('does not take one rejection for another because of the fields it carries', async () => {
    // Trägt die Fenster-Ablehnung künftig auch Bestellungen, bleibt sie die Fenster-Ablehnung.
    const both = { ...windows, orders: AFFECTED.orders };
    expect(await apiWith(reply(409, both)).setDay(2, { windows: [] })).toEqual({
      status: 'invalid_windows',
      windows: windows.windows,
    });
    // Eine Überschneidung ohne ihre Kennung ist keine bekannte Ablehnung, auch nicht mit fremden Feldern.
    const noId = { ok: false, error: 'closure_overlap', orders: AFFECTED.orders, added: 1 };
    expect(await apiWith(reply(409, noId)).addClosure(closure)).toEqual({ status: 'unclear' });
  });
});
