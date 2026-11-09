import { describe, expect, it, vi } from 'vitest';
import { createOwnerZonesApi } from './owner-zones';

// Lieferzonen des Inhabers an der Grenze: nie ein Wurf, je Antwort ein typisiertes Ergebnis. Was kein sicheres Ja
// oder Nein ist (Netz, Zeitlimit, 5xx, unverständliche Antwort), heißt `unclear`. Erfundene Testdaten.

const ZONE = '33333333-3333-4333-8333-333333333333';
const OTHER_ZONE = '55555555-5555-4555-8555-555555555555';
const AREA = '44444444-4444-4444-8444-444444444444';

const READ = {
  zones: [
    {
      id: ZONE,
      name: 'Zone Nord (erfunden)',
      delivery_time_minutes: 30,
      delivery_fee_cents: 250,
      min_order_cents: 1500,
      areas: [{ id: AREA, postal_code: '99901', district: null }],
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
    name: 'Zone Neu (erfunden)',
    delivery_time_minutes: null,
    delivery_fee_cents: 250,
    min_order_cents: 1500,
    areas: [],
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

  it('names the zone that already holds a place', async () => {
    const outcome = await apiWith(
      reply(409, { ok: false, error: 'area_taken', zone_id: OTHER_ZONE, area_index: 1 }),
    ).createZone(zone);
    expect(outcome).toEqual({ status: 'area_taken', zoneId: OTHER_ZONE, areaIndex: 1 });
  });

  it('adds a place and returns its id', async () => {
    const fetchImpl = reply(201, { ok: true, areaId: AREA });
    expect(await apiWith(fetchImpl).addArea(ZONE, { postal_code: '99902' })).toEqual({
      status: 'ok',
      areaId: AREA,
    });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(`/api/delivery-zones/${ZONE}/areas`);
  });

  it('knows a place of this or another zone without an index', async () => {
    const outcome = await apiWith(
      reply(409, { ok: false, error: 'area_taken', zone_id: ZONE }),
    ).addArea(ZONE, { postal_code: '99901' });
    expect(outcome).toEqual({ status: 'area_taken', zoneId: ZONE, areaIndex: null });
  });

  it.each([
    [
      'updateZone',
      (api: ReturnType<typeof apiWith>) => api.updateZone(ZONE, { name: 'Neu' }),
      `/api/delivery-zones/${ZONE}`,
    ],
    [
      'removeArea',
      (api: ReturnType<typeof apiWith>) => api.removeArea(AREA),
      `/api/delivery-zone-areas/${AREA}/remove`,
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
    [400, { error: 'invalid_input' }, { status: 'invalid' }],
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
