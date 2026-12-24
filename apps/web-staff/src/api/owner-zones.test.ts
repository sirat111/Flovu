import { describe, expect, it, vi } from 'vitest';
import { createOwnerZonesApi } from './owner-zones';

// Lieferzonen des Inhabers an der Grenze: nie ein Wurf, je Antwort ein typisiertes Ergebnis. Was kein sicheres Ja
// oder Nein ist (Netz, Zeitlimit, 5xx, unverständliche Antwort), heißt `unclear`. Erfundene Testdaten.

const ZONE = '33333333-3333-4333-8333-333333333333';
const OTHER_ZONE = '55555555-5555-4555-8555-555555555555';

const READ = {
  zones: [
    {
      id: ZONE,
      name: 'Neudorf/Nord (erfunden)',
      postal_code: '99901',
      delivery_time_minutes: 30,
      delivery_fee_cents: 250,
      min_order_cents: 1500,
      has_streets: true,
    },
  ],
  incomplete: [],
  pickup_time_minutes: 20,
  delivery_raster_minutes: [15, 30],
  pickup_raster_minutes: [10, 20],
};

function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers })),
  );
}

function apiWith(fetchImpl: typeof fetch) {
  return createOwnerZonesApi(fetchImpl, 1000);
}

describe('getZones', () => {
  it('reads the zones of the own restaurant', async () => {
    const fetchImpl = reply(200, READ);
    expect(await apiWith(fetchImpl).getZones()).toEqual({ status: 'ok', zones: READ });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/delivery-zones');
    expect(init?.method).toBe('GET');
  });

  it.each([
    [401, { error: 'unauthorized' }, 'session_expired'],
    [500, { error: 'x' }, 'failed'],
    [200, { zones: 'kaputt' }, 'failed'],
  ])('maps %i to %s', async (status, body, expected) => {
    expect(await apiWith(reply(status, body)).getZones()).toEqual({ status: expected });
  });
});

describe('writing', () => {
  const zone = {
    name: 'Neudorf/Süd (erfunden)',
    postal_code: '99901',
    delivery_time_minutes: null,
    delivery_fee_cents: 250,
    min_order_cents: 1500,
  };

  it('creates a zone and returns its id', async () => {
    const fetchImpl = reply(201, { ok: true, zoneId: ZONE });
    expect(await apiWith(fetchImpl).createZone(zone)).toEqual({ status: 'ok', zoneId: ZONE });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/delivery-zones');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    expect(JSON.parse(String(init?.body))).toEqual(zone);
  });

  it('names the zone that already has the name, when creating and when renaming', async () => {
    const taken = { ok: false, error: 'name_taken', zone_id: OTHER_ZONE };
    expect(await apiWith(reply(409, taken)).createZone(zone)).toEqual({
      status: 'name_taken',
      zoneId: OTHER_ZONE,
    });
    expect(await apiWith(reply(409, taken)).updateZone(ZONE, { name: zone.name })).toEqual({
      status: 'name_taken',
      zoneId: OTHER_ZONE,
    });
  });

  it('sends a new postal code of a zone', async () => {
    const fetchImpl = reply(200, { ok: true, changed: true });
    await apiWith(fetchImpl).updateZone(ZONE, { postal_code: '99902' });
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toEqual({
      postal_code: '99902',
    });
  });

  it('passes the field paths of a 400 on, never values', async () => {
    const outcome = await apiWith(
      reply(400, {
        error: 'invalid_input',
        issues: [{ path: 'postal_code', code: 'too_big' }],
      }),
    ).createZone(zone);
    expect(outcome).toEqual({ status: 'invalid', paths: ['postal_code'] });
  });

  it.each([
    [
      'updateZone',
      (api: ReturnType<typeof apiWith>) => api.updateZone(ZONE, { name: 'Neu' }),
      `/api/delivery-zones/${ZONE}`,
    ],
    [
      'archiveZone',
      (api: ReturnType<typeof apiWith>) => api.archiveZone(ZONE),
      `/api/delivery-zones/${ZONE}/archive`,
    ],
    [
      'setPickupTime',
      (api: ReturnType<typeof apiWith>) => api.setPickupTime(30),
      '/api/pickup-time',
    ],
  ] as const)('%s posts to its path and reports changed', async (_label, call, path) => {
    const fetchImpl = reply(200, { ok: true, changed: true });
    expect(await call(apiWith(fetchImpl))).toEqual({ status: 'ok', changed: true });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(path);
  });

  it.each([
    [409, { ok: false, error: 'values_missing' }, { status: 'values_missing' }],
    [409, { ok: false, error: 'off_raster' }, { status: 'off_raster' }],
    [409, { ok: false, error: 'other' }, { status: 'unclear' }],
    [404, { error: 'not_found' }, { status: 'not_found' }],
    [403, { error: 'forbidden' }, { status: 'forbidden' }],
    [400, { error: 'invalid_input' }, { status: 'invalid', paths: [] }],
    [401, { error: 'unauthorized' }, { status: 'session_expired' }],
    [502, { error: 'x' }, { status: 'unclear' }],
  ])('maps %i %j', async (status, body, expected) => {
    expect(await apiWith(reply(status, body)).updateZone(ZONE, { name: 'Neu' })).toEqual(expected);
  });

  it('passes the wait of a brake on', async () => {
    const outcome = await apiWith(
      reply(429, { error: 'too_many_requests' }, { 'retry-after': '30' }),
    ).setPickupTime(30);
    expect(outcome).toEqual({ status: 'rate_limited', retryAfterSeconds: 30 });
  });

  it('calls a network failure unclear without throwing', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    await expect(apiWith(fetchImpl).archiveZone(ZONE)).resolves.toEqual({ status: 'unclear' });
  });
});

// Ein neuerer Server darf in einer Ablehnung Felder schicken, die diese Fassung nicht kennt (ADR 0025, Nachtrag).
describe('rejections with a field this version does not know', () => {
  const zone = {
    name: 'Neudorf/Süd (erfunden)',
    postal_code: '99901',
    delivery_time_minutes: null,
    delivery_fee_cents: 250,
    min_order_cents: 1500,
  };

  it('still names the zone that already has the name', async () => {
    const taken = { ok: false, error: 'name_taken', zone_id: OTHER_ZONE, added: 1 };
    expect(await apiWith(reply(409, taken)).createZone(zone)).toEqual({
      status: 'name_taken',
      zoneId: OTHER_ZONE,
    });
  });

  it('does not take another rejection for a taken name', async () => {
    const missing = { ok: false, error: 'values_missing', zone_id: OTHER_ZONE, added: 1 };
    expect(await apiWith(reply(409, missing)).createZone(zone)).toEqual({
      status: 'values_missing',
    });
    const noId = { ok: false, error: 'name_taken', added: 1 };
    expect(await apiWith(reply(409, noId)).createZone(zone)).toEqual({ status: 'unclear' });
  });

  it('reads the zones with a field this version does not know', async () => {
    const body = { ...READ, added: 1, zones: [{ ...READ.zones[0], added: 2 }] };
    expect(await apiWith(reply(200, body)).getZones()).toEqual({ status: 'ok', zones: READ });
  });
});
