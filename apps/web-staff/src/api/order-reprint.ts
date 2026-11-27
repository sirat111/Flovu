import {
  RequestReprintResponseSchema,
  type RequestReprintBody,
  type RequestReprintRefusal,
} from '@fluvo/schemas';
import type { TransportSignal } from '../connectivity/transport-signal';
import { DEFAULT_TIMEOUT_MS, readParsed, retryAfterSecondsOf, timedRequest } from './http';

// Nachdruck eines Bon-Exemplars (FA-06 4d), `POST /orders/:id/reprint`. Same-origin `fetch` mit Zeitlimit, jede
// Antwort an der Grenze mit dem Schema des Servers geprüft, nichts wird geworfen. Sicher ist nur ein 200 mit der
// Erfolgs-Form („angefordert“, nie „gedruckt“) und eine fachliche Ablehnung (409) in der Form des Servers. Was die App
// nicht sicher versteht, ist `unclear`: Ob ein Auftrag entstand, ist dann offen, wiederholt wird nur mit demselben
// Schlüssel. `connection`: keine Antwort (Netz, eigenes Zeitlimit); `server`: 5xx oder eine fremde Form. In der
// Adresse steht nur die Bestell-ID (Regel 8).

// Der wiederholbare Fall steht für sich (`in_progress`).
export type ReprintRefusalCode = Exclude<RequestReprintRefusal, 'request_in_progress'>;

export type ReprintOutcome =
  | { readonly status: 'requested' }
  | { readonly status: 'refused'; readonly error: ReprintRefusalCode }
  // Derselbe Schlüssel läuft gerade in einer zweiten Anfrage: nach der Wartezeit mit demselben Schlüssel wiederholen.
  | { readonly status: 'in_progress'; readonly retryAfterSeconds: number }
  | { readonly status: 'not_found' }
  | { readonly status: 'rate_limited'; readonly retryAfterSeconds: number }
  | { readonly status: 'session_expired' }
  // 400 oder 403: vor dem Befehl abgelehnt, sicher nichts angefordert.
  | { readonly status: 'rejected' }
  | { readonly status: 'unclear'; readonly cause: 'connection' | 'server' };

// Eigene Schnittstelle neben dem Detail-Lesen: ohne sie zeigt das Blatt keinen Abschnitt „Ausdrucken“, und die
// Test-Doubles des Blatts bleiben gültig.
export interface OrderReprintApi {
  requestReprint(orderId: string, body: RequestReprintBody): Promise<ReprintOutcome>;
}

const API_BASE = '/api';
const FROM_SERVER: ReprintOutcome = { status: 'unclear', cause: 'server' };

async function outcomeOf(res: Response): Promise<ReprintOutcome> {
  switch (res.status) {
    case 200: {
      const body = await readParsed(res, RequestReprintResponseSchema);
      return body?.ok === true ? { status: 'requested' } : FROM_SERVER;
    }
    case 409: {
      const body = await readParsed(res, RequestReprintResponseSchema);
      if (body === undefined || body.ok) return FROM_SERVER;
      if (body.error === 'request_in_progress') {
        return { status: 'in_progress', retryAfterSeconds: retryAfterSecondsOf(res) };
      }
      return { status: 'refused', error: body.error };
    }
    case 404:
      return { status: 'not_found' };
    case 429:
      return { status: 'rate_limited', retryAfterSeconds: retryAfterSecondsOf(res) };
    case 401:
      return { status: 'session_expired' };
    case 400:
    case 403:
      return { status: 'rejected' };
    default:
      return FROM_SERVER;
  }
}

export function createOrderReprintApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): OrderReprintApi {
  return {
    async requestReprint(orderId, body) {
      // Keiner Umleitung folgen (wie die übrigen Befehle): ein 307/308 schickte den Body an eine andere Adresse.
      const result = await timedRequest(
        fetchImpl,
        `${API_BASE}/orders/${encodeURIComponent(orderId)}/reprint`,
        {
          method: 'POST',
          credentials: 'same-origin',
          redirect: 'error',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
        timeoutMs,
        outcomeOf,
        undefined,
        transport,
      );
      if (result.status === 'network' || result.status === 'timeout') {
        return { status: 'unclear', cause: 'connection' };
      }
      // Ein Wurf beim Lesen der Antwort: die Anfrage kam an, ihr Ausgang ist offen.
      if (result.status === 'error') return FROM_SERVER;
      return result;
    },
  };
}
