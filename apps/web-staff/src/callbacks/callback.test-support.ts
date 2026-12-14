import type { CallbackTicketList, CallbackTicketView } from '@fluvo/schemas';
import type {
  CallbackTicketsApi,
  GetCallbackTicketsResult,
  ResolveCallbackTicketResult,
} from '../api/callback-tickets';

// Erfundene Rückruf-Zettel für die Tests; Rufnummern aus dem Testbereich.

export const CHECKED_AT = '2026-10-06T17:42:00.000Z'; // 19:42 Europe/Berlin

export function ticketId(n: number): string {
  return `0c0c0c0c-0c0c-4c0c-8c0c-${String(n).padStart(12, '0')}`;
}

export const VARIANT_ID = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
export const ITEM_ID = '0a0a0a0a-0a0a-4a0a-8a0a-000000000002';
export const ORDER_ID = '0f0f0f0f-0f0f-4f0f-8f0f-000000000415';

// Ein offener Zettel mit Nummer und ohne Entwurf, 18 Minuten alt.
export function ticket(n: number, overrides: Partial<CallbackTicketView> = {}): CallbackTicketView {
  return {
    ticket_id: ticketId(n),
    created_at: '2026-10-06T17:24:00.000Z',
    resolved_at: null,
    reason: 'asked_for_human',
    callback_phone: `+49 30 23125 ${String(n).padStart(3, '0')}`,
    incomplete: false,
    order: null,
    draft: null,
    ...overrides,
  };
}

export function listOf(
  open: readonly CallbackTicketView[],
  overrides: Partial<CallbackTicketList> = {},
): CallbackTicketList {
  return { open: [...open], open_more: 0, resolved: [], checked_at: CHECKED_AT, ...overrides };
}

type Answer = CallbackTicketList | GetCallbackTicketsResult;

function resultOf(answer: Answer): GetCallbackTicketsResult {
  // Jede Antwort ein neues Objekt, wie vom Netz.
  return 'status' in answer ? answer : { status: 'ok', list: { ...answer } };
}

const RESOLVED: ResolveCallbackTicketResult = { status: 'ok', changed: true };

// Antworten der Reihe nach; die letzte gilt für alle weiteren Abfragen. `resolved`: die Kennungen in der Reihenfolge,
// in der „Erledigt“ hinausging.
export function fakeCallbacksApi(
  answers: readonly Answer[],
  resolve: (
    id: string,
  ) => ResolveCallbackTicketResult | Promise<ResolveCallbackTicketResult> = () => RESOLVED,
) {
  const queue = [...answers];
  const resolved: string[] = [];
  let calls = 0;
  const api: CallbackTicketsApi = {
    getCallbackTickets() {
      calls += 1;
      const next = queue.length > 1 ? queue.shift() : queue[0];
      return Promise.resolve(next === undefined ? { status: 'error' } : resultOf(next));
    },
    resolveCallbackTicket(id) {
      resolved.push(id);
      return Promise.resolve(resolve(id));
    },
  };
  return { api, calls: () => calls, resolved };
}
