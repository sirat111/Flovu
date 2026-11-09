import {
  AddDeliveryZoneAreaResponseSchema,
  CreateDeliveryZoneResponseSchema,
  DeliveryZoneAreaTakenResponseSchema,
  DeliveryZoneCommandResponseSchema,
  DeliveryZonesResponseSchema,
  ErrorCodeResponseSchema,
  type AddDeliveryZoneAreaBody,
  type CreateDeliveryZoneBody,
  type DeliveryZonesResponse,
  type UpdateDeliveryZoneBody,
} from '@fluvo/schemas';
import type { TransportSignal } from '../connectivity/transport-signal';
import {
  DEFAULT_TIMEOUT_MS,
  readParsed,
  retryAfterSecondsOf,
  timedRequest,
  type TransportFailure,
} from './http';

// Lieferzonen und Abholzeit des Inhabers (FA-17). Same-origin `fetch` mit Zeitlimit, jede Antwort an der Grenze
// geprüft, nichts wird geworfen. `unclear` heißt: Ob es gespeichert ist, ist offen (Netz, Zeitlimit, 5xx,
// unverständliche Antwort); die Seite lädt dann neu und zeigt den Stand des Servers.

export type ZoneRejection =
  | { readonly status: 'area_taken'; readonly zoneId: string; readonly areaIndex: number | null }
  | { readonly status: 'values_missing' }
  | { readonly status: 'off_raster' }
  | { readonly status: 'not_found' }
  | { readonly status: 'forbidden' }
  | { readonly status: 'invalid' }
  | { readonly status: 'session_expired' }
  | { readonly status: 'rate_limited'; readonly retryAfterSeconds: number }
  | { readonly status: 'unclear' };

export type ZoneCommandOutcome =
  { readonly status: 'ok'; readonly changed: boolean } | ZoneRejection;
export type CreateZoneOutcome = { readonly status: 'ok'; readonly zoneId: string } | ZoneRejection;
export type AddAreaOutcome = { readonly status: 'ok'; readonly areaId: string } | ZoneRejection;

export type GetZonesResult =
  | { readonly status: 'ok'; readonly zones: DeliveryZonesResponse }
  | { readonly status: 'session_expired' }
  | { readonly status: 'failed' };

export interface OwnerZonesApi {
  getZones(): Promise<GetZonesResult>;
  createZone(body: CreateDeliveryZoneBody): Promise<CreateZoneOutcome>;
  updateZone(zoneId: string, body: UpdateDeliveryZoneBody): Promise<ZoneCommandOutcome>;
  addArea(zoneId: string, body: AddDeliveryZoneAreaBody): Promise<AddAreaOutcome>;
  removeArea(areaId: string): Promise<ZoneCommandOutcome>;
  archiveZone(zoneId: string): Promise<ZoneCommandOutcome>;
  setPickupTime(minutes: number): Promise<ZoneCommandOutcome>;
}

const API_BASE = '/api';
const UNCLEAR = { status: 'unclear' } as const;
const FAILED = { status: 'failed' } as const;

function isTransportFailure(result: { readonly status: string }): result is TransportFailure {
  return result.status === 'network' || result.status === 'timeout' || result.status === 'error';
}

async function conflictOf(res: Response): Promise<ZoneRejection> {
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    // Kein JSON: offen, nie ein sicheres Nein.
    return UNCLEAR;
  }
  const taken = DeliveryZoneAreaTakenResponseSchema.safeParse(body);
  if (taken.success) {
    return {
      status: 'area_taken',
      zoneId: taken.data.zone_id,
      areaIndex: taken.data.area_index ?? null,
    };
  }
  const code = ErrorCodeResponseSchema.safeParse(body);
  if (!code.success) return UNCLEAR;
  if (code.data.error === 'values_missing') return { status: 'values_missing' };
  if (code.data.error === 'off_raster') return { status: 'off_raster' };
  return UNCLEAR;
}

async function rejectionOf(res: Response): Promise<ZoneRejection> {
  switch (res.status) {
    case 400:
      return { status: 'invalid' };
    case 401:
      return { status: 'session_expired' };
    case 403:
      return { status: 'forbidden' };
    case 404:
      return { status: 'not_found' };
    case 409:
      return conflictOf(res);
    case 429:
      return { status: 'rate_limited', retryAfterSeconds: retryAfterSecondsOf(res) };
    default:
      return UNCLEAR;
  }
}

export function createOwnerZonesApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): OwnerZonesApi {
  async function post<T extends { readonly status: string }>(
    path: string,
    body: unknown,
    handle: (res: Response) => Promise<T | ZoneRejection>,
  ): Promise<T | ZoneRejection> {
    const result = await timedRequest(
      fetchImpl,
      `${API_BASE}${path}`,
      {
        method: 'POST',
        credentials: 'same-origin',
        redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      timeoutMs,
      handle,
      undefined,
      transport,
    );
    return isTransportFailure(result) ? UNCLEAR : result;
  }

  async function command(path: string, body: unknown): Promise<ZoneCommandOutcome> {
    return post<ZoneCommandOutcome>(path, body, async (res) => {
      if (res.status !== 200) return rejectionOf(res);
      const parsed = await readParsed(res, DeliveryZoneCommandResponseSchema);
      return parsed === undefined ? UNCLEAR : { status: 'ok', changed: parsed.changed };
    });
  }

  return {
    async getZones() {
      const result = await timedRequest(
        fetchImpl,
        `${API_BASE}/delivery-zones`,
        { method: 'GET', credentials: 'same-origin', redirect: 'error' },
        timeoutMs,
        async (res): Promise<GetZonesResult> => {
          if (res.status === 401) return { status: 'session_expired' };
          if (res.status !== 200) return FAILED;
          const zones = await readParsed(res, DeliveryZonesResponseSchema);
          return zones === undefined ? FAILED : { status: 'ok', zones };
        },
        undefined,
        transport,
      );
      return isTransportFailure(result) ? FAILED : result;
    },

    createZone(body) {
      return post<CreateZoneOutcome>('/delivery-zones', body, async (res) => {
        if (res.status !== 201) return rejectionOf(res);
        const parsed = await readParsed(res, CreateDeliveryZoneResponseSchema);
        return parsed === undefined ? UNCLEAR : { status: 'ok', zoneId: parsed.zoneId };
      });
    },

    updateZone(zoneId, body) {
      return command(`/delivery-zones/${encodeURIComponent(zoneId)}`, body);
    },

    addArea(zoneId, body) {
      return post<AddAreaOutcome>(
        `/delivery-zones/${encodeURIComponent(zoneId)}/areas`,
        body,
        async (res) => {
          if (res.status !== 201) return rejectionOf(res);
          const parsed = await readParsed(res, AddDeliveryZoneAreaResponseSchema);
          return parsed === undefined ? UNCLEAR : { status: 'ok', areaId: parsed.areaId };
        },
      );
    },

    removeArea(areaId) {
      return command(`/delivery-zone-areas/${encodeURIComponent(areaId)}/remove`, {});
    },

    archiveZone(zoneId) {
      return command(`/delivery-zones/${encodeURIComponent(zoneId)}/archive`, {});
    },

    setPickupTime(minutes) {
      return command('/pickup-time', { pickup_time_minutes: minutes });
    },
  };
}
