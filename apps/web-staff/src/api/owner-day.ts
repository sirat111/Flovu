import {
  DaySummaryResponseSchema,
  ReviewIncompleteOrdersResultSchema,
  type DaySummaryResponse,
} from '@fluvo/schemas';
import type { TransportSignal } from '../connectivity/transport-signal';
import { DEFAULT_TIMEOUT_MS, readParsed, timedRequest } from './http';

// Tageszahlen der Inhaber-Übersicht (Summe laut Bons nur als Anzeige, ADR 0033) und „Gesehen“ an einem Hinweis auf
// unvollständig gespeicherte, beendete Bestellungen (ADR 0041). Same-origin `fetch` mit Zeitlimit, die Antwort an der
// Grenze geprüft, nichts wird geworfen. Was keine gültige Antwort ist, heißt beim Lesen `failed`; die Übersicht
// bietet dann „Erneut versuchen“ oder wartet auf die Verbindung.

export type GetDaySummaryResult =
  | { readonly status: 'ok'; readonly summary: DaySummaryResponse }
  | { readonly status: 'session_expired' }
  | { readonly status: 'failed' };

// Wie bei den übrigen Befehlen zählt, ob der Ausgang SICHER ist: `rejected` heißt, der Server hat abgelehnt und nichts
// geschrieben (falsch geformt, unbekannt, noch offen, nicht unvollständig, gebremst); alles andere ist `unclear`, die
// Übersicht lädt dann neu und zeigt den echten Stand. Wiederholen ist wirkungslos (`changed: false`).
export type ReviewIncompleteResult =
  | { readonly status: 'reviewed'; readonly changed: boolean }
  | { readonly status: 'rejected' }
  | { readonly status: 'forbidden' }
  | { readonly status: 'session_expired' }
  | { readonly status: 'unclear' };

export interface OwnerDayApi {
  getDaySummary(): Promise<GetDaySummaryResult>;
  // Die Bestell-IDs genau eines Hinweises.
  reviewIncompleteOrders(orderIds: readonly string[]): Promise<ReviewIncompleteResult>;
}

const FAILED = { status: 'failed' } as const;
const UNCLEAR = { status: 'unclear' } as const;
const REJECTED = { status: 'rejected' } as const;

export function createOwnerDayApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): OwnerDayApi {
  return {
    async getDaySummary() {
      const result = await timedRequest(
        fetchImpl,
        '/api/business-days/today',
        { method: 'GET', credentials: 'same-origin', redirect: 'error' },
        timeoutMs,
        async (res): Promise<GetDaySummaryResult> => {
          if (res.status === 401) return { status: 'session_expired' };
          if (res.status !== 200) return FAILED;
          const summary = await readParsed(res, DaySummaryResponseSchema);
          return summary === undefined ? FAILED : { status: 'ok', summary };
        },
        undefined,
        transport,
      );
      return result.status === 'timeout' || result.status === 'network' || result.status === 'error'
        ? FAILED
        : result;
    },

    async reviewIncompleteOrders(orderIds) {
      const result = await timedRequest(
        fetchImpl,
        '/api/incomplete-orders/review',
        {
          method: 'POST',
          credentials: 'same-origin',
          redirect: 'error',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ order_ids: orderIds }),
        },
        timeoutMs,
        async (res): Promise<ReviewIncompleteResult> => {
          if (res.status === 401) return { status: 'session_expired' };
          if (res.status === 403) return { status: 'forbidden' };
          // Abgelehnt, bevor etwas geschrieben wurde: falsch geformt, unbekannt oder gebremst.
          if (res.status === 400 || res.status === 404 || res.status === 429) return REJECTED;
          if (res.status !== 200 && res.status !== 409) return UNCLEAR;
          const parsed = await readParsed(res, ReviewIncompleteOrdersResultSchema);
          if (parsed === undefined) return UNCLEAR;
          if (parsed.ok) {
            return res.status === 200 ? { status: 'reviewed', changed: parsed.changed } : UNCLEAR;
          }
          return res.status === 409 ? REJECTED : UNCLEAR;
        },
        undefined,
        transport,
      );
      return result.status === 'timeout' || result.status === 'network' || result.status === 'error'
        ? UNCLEAR
        : result;
    },
  };
}
