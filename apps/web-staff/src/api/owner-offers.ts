import {
  InvalidInputResponseSchema,
  OfferCommandResponseSchema,
  OwnerOffersResponseSchema,
  type OwnerOffersResponse,
} from '@fluvo/schemas';
import type { TransportSignal } from '../connectivity/transport-signal';
import {
  DEFAULT_TIMEOUT_MS,
  readParsed,
  retryAfterSecondsOf,
  timedRequest,
  type TransportFailure,
} from './http';

// Tagespreis-Angebote des Inhabers (ADR 0065 Punkt 2). Same-origin `fetch` mit Zeitlimit, jede Antwort an der Grenze
// geprüft, nichts wird geworfen. `unclear` heißt: Ob es angekommen ist, ist offen (Netz, Zeitlimit, 5xx, unverständliche
// Antwort); die Seite lädt dann neu und zeigt den Stand des Servers. Pflege nur online (ADR 0013/0051): keine
// Warteschlange.

export type OfferRejection =
  | { readonly status: 'not_found' }
  | { readonly status: 'forbidden' }
  // Feldpfade der Prüfung (ohne Werte); leer, wenn der Kern selbst ablehnt.
  | { readonly status: 'invalid'; readonly paths: readonly string[] }
  | { readonly status: 'session_expired' }
  | { readonly status: 'rate_limited'; readonly retryAfterSeconds: number }
  | { readonly status: 'unclear' };

export type OfferCommandOutcome =
  { readonly status: 'ok'; readonly changed: boolean } | OfferRejection;

export type GetOffersResult =
  | { readonly status: 'ok'; readonly offers: OwnerOffersResponse }
  | { readonly status: 'session_expired' }
  | { readonly status: 'failed' };

export interface OwnerOffersApi {
  getOffers(): Promise<GetOffersResult>;
  setActive(offerId: string, active: boolean): Promise<OfferCommandOutcome>;
}

const API_BASE = '/api';
const UNCLEAR = { status: 'unclear' } as const;
const FAILED = { status: 'failed' } as const;

function isTransportFailure(result: { readonly status: string }): result is TransportFailure {
  return result.status === 'network' || result.status === 'timeout' || result.status === 'error';
}

// Ablehnungen ohne fachlichen Code. Eine 409 bleibt offen: Beim Schalten kennt der Server keine, und Anlegen und Ändern
// lesen ihre Codes selbst.
async function rejectionOf(res: Response): Promise<OfferRejection> {
  switch (res.status) {
    case 400: {
      const body = await readParsed(res, InvalidInputResponseSchema);
      return { status: 'invalid', paths: body?.issues?.map((issue) => issue.path) ?? [] };
    }
    case 401:
      return { status: 'session_expired' };
    case 403:
      return { status: 'forbidden' };
    case 404:
      return { status: 'not_found' };
    case 429:
      return { status: 'rate_limited', retryAfterSeconds: retryAfterSecondsOf(res) };
    default:
      return UNCLEAR;
  }
}

export function createOwnerOffersApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): OwnerOffersApi {
  async function post<T extends { readonly status: string }>(
    path: string,
    body: unknown,
    handle: (res: Response) => Promise<T | OfferRejection>,
  ): Promise<T | OfferRejection> {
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

  async function command(path: string, body: unknown): Promise<OfferCommandOutcome> {
    return post<OfferCommandOutcome>(path, body, async (res) => {
      if (res.status !== 200) return rejectionOf(res);
      const parsed = await readParsed(res, OfferCommandResponseSchema);
      return parsed === undefined ? UNCLEAR : { status: 'ok', changed: parsed.changed };
    });
  }

  return {
    async getOffers() {
      const result = await timedRequest(
        fetchImpl,
        `${API_BASE}/offers`,
        { method: 'GET', credentials: 'same-origin', redirect: 'error' },
        timeoutMs,
        async (res): Promise<GetOffersResult> => {
          if (res.status === 401) return { status: 'session_expired' };
          if (res.status !== 200) return FAILED;
          const offers = await readParsed(res, OwnerOffersResponseSchema);
          return offers === undefined ? FAILED : { status: 'ok', offers };
        },
        undefined,
        transport,
      );
      return isTransportFailure(result) ? FAILED : result;
    },

    setActive(offerId, active) {
      return command(`/offers/${encodeURIComponent(offerId)}/active`, { active });
    },
  };
}
