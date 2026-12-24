import {
  CallbackTicketListSchema,
  ResolveCallbackTicketResponseSchema,
  type CallbackTicketList,
} from '@fluvo/schemas';
import type { TransportSignal } from '../connectivity/transport-signal';
import { DEFAULT_TIMEOUT_MS, readParsed, retryAfterSecondsOf, timedRequest } from './http';

// Rückruf-Zettel der Telefon-KI (ADR 0074): `GET /api/callback-tickets` und „Erledigt“
// (`POST /api/callback-tickets/:id/resolve`). In der Adresse steht nur die Kennung des Zettels, nie Nummer, Name oder
// Adresse (Regel 8).

export type GetCallbackTicketsResult =
  | { readonly status: 'ok'; readonly list: CallbackTicketList }
  | {
      readonly status: 'session_expired' | 'network' | 'timeout' | 'error';
      // Der Server hat gebremst (429) und diese Wartezeit genannt.
      readonly retryAfterSeconds?: number | undefined;
    };

// `not_found`: Den Zettel gibt es nicht mehr. `rejected`: sicher nicht erledigt. `unclear`: ohne sichere Antwort; er
// kann erledigt sein. Ein zweiter Versuch schadet nie, der Server antwortet dann mit `changed: false`.
export type ResolveCallbackTicketResult =
  | { readonly status: 'ok'; readonly changed: boolean }
  | { readonly status: 'not_found' | 'rejected' | 'unclear' | 'session_expired' };

export interface CallbackTicketsApi {
  getCallbackTickets(): Promise<GetCallbackTicketsResult>;
  resolveCallbackTicket(ticketId: string): Promise<ResolveCallbackTicketResult>;
}

const PATH = '/api/callback-tickets';
const READ: RequestInit = { method: 'GET', credentials: 'same-origin' };
// `keepalive`: „Erledigt“ geht auch dann noch hinaus, wenn jemand gleich danach die Seite verlässt.
const RESOLVE: RequestInit = {
  method: 'POST',
  credentials: 'same-origin',
  headers: { 'content-type': 'application/json' },
  body: '{}',
  keepalive: true,
};

async function listOf(res: Response): Promise<GetCallbackTicketsResult> {
  if (res.status === 401) return { status: 'session_expired' };
  if (res.status === 429) return { status: 'error', retryAfterSeconds: retryAfterSecondsOf(res) };
  if (res.status !== 200) return { status: 'error' };
  const list = await readParsed(res, CallbackTicketListSchema);
  return list === undefined ? { status: 'error' } : { status: 'ok', list };
}

async function resolvedOf(res: Response): Promise<ResolveCallbackTicketResult> {
  if (res.status === 401) return { status: 'session_expired' };
  if (res.status === 404) return { status: 'not_found' };
  if (res.status >= 400 && res.status < 500) return { status: 'rejected' };
  if (res.status !== 200) return { status: 'unclear' };
  const body = await readParsed(res, ResolveCallbackTicketResponseSchema);
  return body === undefined ? { status: 'unclear' } : { status: 'ok', changed: body.changed };
}

// `transport` hört nur vom Erledigen: Die Liste wird im Hintergrund abgefragt; ob die Verbindung trägt, entscheidet, was
// jemand auslöst (wie beim Druckzustand).
export function createCallbackTicketsApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): CallbackTicketsApi {
  return {
    getCallbackTickets() {
      return timedRequest(fetchImpl, PATH, READ, timeoutMs, listOf);
    },
    async resolveCallbackTicket(ticketId) {
      const result = await timedRequest(
        fetchImpl,
        `${PATH}/${encodeURIComponent(ticketId)}/resolve`,
        RESOLVE,
        timeoutMs,
        resolvedOf,
        undefined,
        transport,
      );
      // Ohne Antwort weiß niemand, ob der Befehl ankam.
      return result.status === 'network' || result.status === 'timeout' || result.status === 'error'
        ? { status: 'unclear' }
        : result;
    },
  };
}
