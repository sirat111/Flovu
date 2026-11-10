import { describe, expect, it } from 'vitest';
import { DeliveryPlacesResponseSchema, type DeliveryPlacesResponse } from '@fluvo/schemas';
import { createNewOrderApi } from './new-order';

// Orte des eigenen Liefergebiets für die Lieferung von Hand (`GET /api/delivery-places`):
// same-origin `fetch` mit Zeitlimit, die 200-Antwort an der Grenze mit dem Schema aus
// @fluvo/schemas geprüft, je Status ein typisiertes Ergebnis, nichts geworfen. Die Oberfläche
// braucht nur die anbietbaren Orte; was der Server als nicht anbietbar meldet (`incomplete`), steht
// dort nur mit ID und Grund und wird nicht angeboten. Erfundene Testdaten.

const ZONE_NORTH = '0d1d0d1d-0d1d-4d1d-8d1d-000000000001';
const ZONE_CENTRE = '0d1d0d1d-0d1d-4d1d-8d1d-000000000002';
const PLACE_ALTDORF = '0d2d0d2d-0d2d-4d2d-8d2d-000000000001';
const PLACE_CENTRE = '0d2d0d2d-0d2d-4d2d-8d2d-000000000002';
const PLACE_BROKEN = '0d2d0d2d-0d2d-4d2d-8d2d-000000000003';

interface RecordedCall {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

function stubFetch(responder: () => Promise<Response> | Response): {
  readonly fetchImpl: typeof fetch;
  readonly calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  // Testdouble für die globale fetch-Signatur; die Überladungen von `fetch` lassen sich ohne Cast
  // nicht nachbilden.
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(input), init });
    return responder();
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

// Testdouble wie oben: eine fetch-Ablehnung ohne unseren Abbruch (offline).
const rejectingFetch = (async () => {
  throw new TypeError('offline');
}) as typeof fetch;

// Hängt, bis unser AbortController abbricht.
function hangingFetch(): typeof fetch {
  // Testdouble für die globale fetch-Signatur, siehe stubFetch.
  return ((_input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(new DOMException('aborted', 'AbortError')),
      );
    })) as typeof fetch;
}

const PLACES: DeliveryPlacesResponse = DeliveryPlacesResponseSchema.parse({
  places: [
    {
      zone_id: PLACE_ALTDORF,
      name: 'Altdorf (erfunden)',
      postal_code: '99911',
    },
    {
      zone_id: PLACE_CENTRE,
      name: 'Teststadt-Mitte (erfunden)',
      postal_code: '99910',
    },
  ],
  incomplete: [{ zone_id: PLACE_BROKEN, problem: 'ambiguous_name' }],
});

describe('new-order API: getDeliveryPlaces', () => {
  it('fragt die Orte same-origin als GET an /api/delivery-places an, ohne Body', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, PLACES));
    const api = createNewOrderApi(fetchImpl);

    await api.getDeliveryPlaces();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/delivery-places');
    expect(calls[0]?.init?.method ?? 'GET').toBe('GET');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
    expect(calls[0]?.init?.body ?? null).toBeNull();
  });

  it('folgt keiner Umleitung (wie die POST-Anfragen)', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, PLACES));
    const api = createNewOrderApi(fetchImpl);

    await api.getDeliveryPlaces();
    await api.getMenu();
    await api.getOrderDetail('0d3d0d3d-0d3d-4d3d-8d3d-000000000001');

    expect(calls.map((call) => call.init?.redirect)).toEqual(['error', 'error', 'error']);
  });

  it('reicht die anbietbaren Orte unverändert durch, von den nicht anbietbaren nur die Zahl', async () => {
    const api = createNewOrderApi(stubFetch(() => jsonResponse(200, PLACES)).fetchImpl);

    expect(await api.getDeliveryPlaces()).toEqual({
      status: 'ok',
      places: PLACES.places,
      incompleteCount: 1,
    });
  });

  it('macht aus einer Antwort, die ihr Schema verletzt, `error`', async () => {
    // Zwei Orte mit gleichem Namen wären in der Auswahl nicht zu unterscheiden.
    const twice = {
      places: [PLACES.places[0], { ...PLACES.places[1], name: 'Altdorf (erfunden)' }],
      incomplete: [],
    };
    const api = createNewOrderApi(stubFetch(() => jsonResponse(200, twice)).fetchImpl);

    expect(await api.getDeliveryPlaces()).toEqual({ status: 'error' });
  });

  // Ein Server im alten Stand (Ort mit Ortsteil und Anzeigename, vor ADR 0053) bricht die Oberfläche nicht: Die
  // Antwort fällt an der Grenze durch, die Auswahl sagt „Zonen nicht geladen“.
  it('nimmt die alte Form der Orte nicht an und meldet `error`, ohne zu werfen', async () => {
    const old = {
      places: [
        {
          place_id: PLACE_ALTDORF,
          zone_id: ZONE_NORTH,
          postal_code: '99911',
          district: 'Altdorf (erfunden)',
          display_name: 'Altdorf (erfunden)',
        },
      ],
      incomplete: [{ place_id: PLACE_BROKEN, problem: 'ambiguous_area' }],
    };
    const api = createNewOrderApi(stubFetch(() => jsonResponse(200, old)).fetchImpl);

    await expect(api.getDeliveryPlaces()).resolves.toEqual({ status: 'error' });
  });

  it('nimmt nur 200 als Erfolg', async () => {
    const api = createNewOrderApi(stubFetch(() => jsonResponse(201, PLACES)).fetchImpl);

    expect(await api.getDeliveryPlaces()).toEqual({ status: 'error' });
  });

  it('meldet 401 als abgelaufene Sitzung und 500 als `error`', async () => {
    const expired = createNewOrderApi(stubFetch(() => jsonResponse(401, { error: 'x' })).fetchImpl);
    const failed = createNewOrderApi(stubFetch(() => jsonResponse(500, { error: 'x' })).fetchImpl);

    expect(await expired.getDeliveryPlaces()).toEqual({ status: 'session_expired' });
    expect(await failed.getDeliveryPlaces()).toEqual({ status: 'error' });
  });

  it('meldet eine fetch-Ablehnung als `network` und das Zeitlimit als `timeout`', async () => {
    expect(await createNewOrderApi(rejectingFetch).getDeliveryPlaces()).toEqual({
      status: 'network',
    });
    expect(await createNewOrderApi(hangingFetch(), 5).getDeliveryPlaces()).toEqual({
      status: 'timeout',
    });
  });
});
