import {
  BusinessDayClosingResponseSchema,
  CloseBusinessDayResultSchema,
  ReopenBusinessDayResultSchema,
  type BusinessDayClosingResponse,
  type ReopenReason,
} from '@fluvo/schemas';
import type { TransportSignal } from '../connectivity/transport-signal';
import { DEFAULT_TIMEOUT_MS, readParsed, timedRequest } from './http';

// Tagesabschluss des Inhabers (FA-16 Schritt b, ADR 0033 — ohne Geld). Same-origin `fetch` mit Zeitlimit, jede
// Antwort an der Grenze geprüft, nichts wird geworfen. Beim Abschließen zählt wie bei den übrigen Befehlen, ob der
// Ausgang SICHER ist: Was der Server sicher abgelehnt hat, sagt das; alles andere ist `unclear`, die Seite lädt dann
// neu und zeigt den echten Stand. Abschließen und Wieder-Öffnen sind von sich aus wiederholbar: Ein zweites Mal ändert
// nichts. Geöffnet wird ein bestimmter Abschluss (ADR 0082), deshalb trifft eine späte Wiederholung nie einen neueren.

export type GetClosingResult =
  | { readonly status: 'ok'; readonly closing: BusinessDayClosingResponse }
  | { readonly status: 'not_found' }
  | { readonly status: 'session_expired' }
  | { readonly status: 'failed' };

export type CloseDayResult =
  | { readonly status: 'closed'; readonly changed: boolean }
  // Der Kern hat noch offene Bestellungen gefunden (FA-16): nichts wurde geschlossen.
  | { readonly status: 'not_closable'; readonly openCount: number }
  | { readonly status: 'forbidden' }
  // 400: die Anfrage war falsch geformt, nichts wurde geändert.
  | { readonly status: 'rejected' }
  | { readonly status: 'session_expired' }
  | { readonly status: 'unclear' };

export type ReopenDayResult =
  // Der Abschluss ist zurückgenommen, jetzt oder schon vorher. `dayOpen` false: Der Tag wurde inzwischen neu
  // abgeschlossen.
  | { readonly status: 'reopened'; readonly dayOpen: boolean }
  // Öffnen lässt sich nur der laufende Geschäftstag.
  | { readonly status: 'day_over' }
  | { readonly status: 'forbidden' }
  // 400 und 404: nichts wurde geändert.
  | { readonly status: 'rejected' }
  | { readonly status: 'session_expired' }
  | { readonly status: 'unclear' };

export interface OwnerClosingApi {
  // `day` null: der laufende Geschäftstag.
  getClosing(day: string | null): Promise<GetClosingResult>;
  closeDay(day: string): Promise<CloseDayResult>;
  reopenDay(closingId: string, reason: ReopenReason): Promise<ReopenDayResult>;
}

const API_BASE = '/api/business-days';

export function createOwnerClosingApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): OwnerClosingApi {
  return {
    async getClosing(day) {
      const query = day === null ? '' : `?date=${encodeURIComponent(day)}`;
      const result = await timedRequest(
        fetchImpl,
        `${API_BASE}/closing${query}`,
        { method: 'GET', credentials: 'same-origin', redirect: 'error' },
        timeoutMs,
        async (res): Promise<GetClosingResult> => {
          if (res.status === 401) return { status: 'session_expired' };
          if (res.status === 404) return { status: 'not_found' };
          if (res.status !== 200) return { status: 'failed' };
          const closing = await readParsed(res, BusinessDayClosingResponseSchema);
          return closing === undefined ? { status: 'failed' } : { status: 'ok', closing };
        },
        undefined,
        transport,
      );
      return result.status === 'timeout' || result.status === 'network' || result.status === 'error'
        ? { status: 'failed' }
        : result;
    },

    async closeDay(day) {
      const result = await timedRequest(
        fetchImpl,
        `${API_BASE}/close`,
        {
          method: 'POST',
          credentials: 'same-origin',
          redirect: 'error',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ business_date: day }),
        },
        timeoutMs,
        async (res): Promise<CloseDayResult> => {
          if (res.status === 401) return { status: 'session_expired' };
          if (res.status === 403) return { status: 'forbidden' };
          if (res.status === 400) return { status: 'rejected' };
          if (res.status !== 200 && res.status !== 409) return { status: 'unclear' };
          const parsed = await readParsed(res, CloseBusinessDayResultSchema);
          if (parsed === undefined) return { status: 'unclear' };
          if (parsed.ok) {
            return res.status === 200
              ? { status: 'closed', changed: parsed.changed }
              : { status: 'unclear' };
          }
          if (res.status === 409 && parsed.error === 'day_not_closable') {
            return { status: 'not_closable', openCount: parsed.open_due_orders.length };
          }
          return { status: 'unclear' };
        },
        undefined,
        transport,
      );
      return result.status === 'timeout' || result.status === 'network' || result.status === 'error'
        ? { status: 'unclear' }
        : result;
    },

    async reopenDay(closingId, reason) {
      const result = await timedRequest(
        fetchImpl,
        `${API_BASE}/reopen`,
        {
          method: 'POST',
          credentials: 'same-origin',
          redirect: 'error',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ closing_id: closingId, reason }),
        },
        timeoutMs,
        async (res): Promise<ReopenDayResult> => {
          if (res.status === 401) return { status: 'session_expired' };
          if (res.status === 403) return { status: 'forbidden' };
          if (res.status === 400 || res.status === 404) return { status: 'rejected' };
          if (res.status !== 200 && res.status !== 409) return { status: 'unclear' };
          const parsed = await readParsed(res, ReopenBusinessDayResultSchema);
          if (parsed === undefined) return { status: 'unclear' };
          if (parsed.ok) {
            return res.status === 200
              ? { status: 'reopened', dayOpen: parsed.day_open }
              : { status: 'unclear' };
          }
          return res.status === 409 && parsed.error === 'not_current_day'
            ? { status: 'day_over' }
            : { status: 'unclear' };
        },
        undefined,
        transport,
      );
      return result.status === 'timeout' || result.status === 'network' || result.status === 'error'
        ? { status: 'unclear' }
        : result;
    },
  };
}
