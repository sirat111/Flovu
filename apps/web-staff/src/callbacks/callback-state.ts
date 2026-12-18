import type { CallbackTicketList, CallbackTicketView } from '@fluvo/schemas';
import { REASON_TEXT, openCountText } from './callback-texts';

// Stand der Rückruf-Zettel am Tablet: die letzte Liste des Servers und darüber die eigenen Handgriffe. Ein erledigter
// Zettel verschwindet sofort und bleibt verborgen, auch wenn eine ältere Antwort ihn noch offen nennt; nur „Rückgängig“
// oder ein gescheitertes Erledigen bringt ihn zurück. `said` ist die Ansage für Vorleser.

export type ResolveFailureKind = 'rejected' | 'unclear';

export interface CallbackSaid {
  // Fortlaufend, damit auch ein gleicher Text wieder als neu gilt.
  readonly id: number;
  readonly text: string;
}

export interface CallbacksState {
  readonly list: CallbackTicketList | null;
  // Schon einmal gelistet: kein zweites Mal „neu“.
  readonly seen: ReadonlySet<string>;
  // Neu dazugekommen und noch nicht geöffnet.
  readonly fresh: ReadonlySet<string>;
  readonly hidden: ReadonlySet<string>;
  // Eben erledigt, „Rückgängig“ noch möglich; der Server weiß noch nichts davon.
  readonly undo: CallbackTicketView | null;
  // Am Server unterwegs.
  readonly sending: ReadonlySet<string>;
  // Je Zettel, dessen „Erledigt“ nicht (sicher) ankam.
  readonly failures: ReadonlyMap<string, ResolveFailureKind>;
  readonly said: CallbackSaid | null;
}

export type CallbackAction =
  // `heard`: neue Zettel, die die Hülle außerhalb der Übersicht schon angesagt hat.
  | {
      readonly type: 'loaded';
      readonly list: CallbackTicketList;
      readonly heard?: ReadonlySet<string> | undefined;
    }
  | { readonly type: 'opened'; readonly ticketId: string }
  | { readonly type: 'resolve'; readonly ticket: CallbackTicketView }
  | { readonly type: 'undo' }
  | { readonly type: 'sending'; readonly ticketId: string }
  | { readonly type: 'settled'; readonly ticketId: string }
  | { readonly type: 'failed'; readonly ticketId: string; readonly kind: ResolveFailureKind };

const NONE: ReadonlySet<string> = new Set<string>();

export const INITIAL_CALLBACKS: CallbacksState = {
  list: null,
  seen: NONE,
  fresh: NONE,
  hidden: NONE,
  undo: null,
  sending: NONE,
  failures: new Map(),
  said: null,
};

const RESOLVED_SAID = 'Rückruf erledigt. Rückgängig möglich.';
const REOPENED_SAID = 'Rückruf wieder offen.';
const RESOLVED_ELSEWHERE_SAID = 'Der Rückruf ist inzwischen an anderer Stelle erledigt.';
const FAILED_SAID: Readonly<Record<ResolveFailureKind, string>> = {
  rejected: 'Der Rückruf ist nicht erledigt und steht wieder in der Liste.',
  unclear: 'Offen, ob der Rückruf erledigt ist. Er steht wieder in der Liste.',
};

function plus(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  return new Set([...set, id]);
}

function minus(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  return set.has(id) ? new Set([...set].filter((other) => other !== id)) : set;
}

function without(
  failures: CallbacksState['failures'],
  gone: (id: string) => boolean,
): CallbacksState['failures'] {
  return new Map([...failures].filter(([id]) => !gone(id)));
}

function saying(state: CallbacksState, text: string): CallbacksState {
  return { ...state, said: { id: (state.said?.id ?? 0) + 1, text } };
}

function isListedOpen(state: CallbacksState, ticketId: string): boolean {
  return state.list?.open.some((ticket) => ticket.ticket_id === ticketId) === true;
}

export function visibleTickets(state: CallbacksState): readonly CallbackTicketView[] {
  return state.list?.open.filter((ticket) => !state.hidden.has(ticket.ticket_id)) ?? [];
}

// Nennt der Server den Zettel nicht mehr offen? Bei gekürzter Liste kann ein älterer auch nur dahinter stehen.
export function hasLeftList(
  { list }: Pick<CallbacksState, 'list'>,
  ticket: Pick<CallbackTicketView, 'ticket_id' | 'created_at'>,
): boolean {
  if (list === null || list.open.some((open) => open.ticket_id === ticket.ticket_id)) return false;
  return list.open_more === 0 || Date.parse(ticket.created_at) > oldestOf(list);
}

function oldestOf(list: CallbackTicketList): number {
  return Math.min(...list.open.map((ticket) => Date.parse(ticket.created_at)));
}

// Offene samt den älteren, die der Server nur zählt.
export function openCountOf(state: CallbacksState): number {
  return visibleTickets(state).length + (state.list?.open_more ?? 0);
}

// Neu ist, was noch nie gelistet war. War die vorige Liste gekürzt, kann ein alter Zettel nachrücken, sobald ein
// anderer erledigt ist: Neu ist er dann nur, wenn er jünger ist als der älteste bisher gezeigte.
function newTickets(before: CallbacksState, list: CallbackTicketList): CallbackTicketView[] {
  if (before.list === null) return [];
  const oldestShown =
    before.list.open_more === 0 ? Number.NEGATIVE_INFINITY : oldestOf(before.list);
  return list.open.filter(
    (ticket) => !before.seen.has(ticket.ticket_id) && Date.parse(ticket.created_at) > oldestShown,
  );
}

function loaded(
  state: CallbacksState,
  list: CallbackTicketList,
  heard: ReadonlySet<string> = NONE,
): CallbacksState {
  const added = newTickets(state, list);
  const openIds = new Set(list.open.map((ticket) => ticket.ticket_id));
  const next: CallbacksState = {
    ...state,
    list,
    seen: new Set([...state.seen, ...openIds]),
    fresh: new Set(
      [...state.fresh, ...added.map((ticket) => ticket.ticket_id)].filter((id) => openIds.has(id)),
    ),
    failures: without(state.failures, (id) => !openIds.has(id)),
  };
  const unheard = added.filter((ticket) => !heard.has(ticket.ticket_id));
  const [first] = unheard;
  if (first === undefined) return next;
  const what =
    unheard.length === 1
      ? `Neuer Rückruf: ${REASON_TEXT[first.reason]}`
      : `${unheard.length} neue Rückrufe`;
  return saying(next, `${what}. ${openCountText(openCountOf(next))}.`);
}

export function callbacksReducer(state: CallbacksState, action: CallbackAction): CallbacksState {
  switch (action.type) {
    case 'loaded':
      return loaded(state, action.list, action.heard);
    case 'opened':
      return state.fresh.has(action.ticketId)
        ? { ...state, fresh: minus(state.fresh, action.ticketId) }
        : state;
    case 'resolve': {
      const { ticket } = action;
      return saying(
        {
          ...state,
          hidden: plus(state.hidden, ticket.ticket_id),
          undo: ticket,
          failures: without(state.failures, (id) => id === ticket.ticket_id),
        },
        RESOLVED_SAID,
      );
    }
    case 'undo': {
      if (state.undo === null) return state;
      const { ticket_id: ticketId } = state.undo;
      return saying(
        { ...state, hidden: minus(state.hidden, ticketId), undo: null },
        isListedOpen(state, ticketId) ? REOPENED_SAID : RESOLVED_ELSEWHERE_SAID,
      );
    }
    case 'sending':
      return {
        ...state,
        undo: state.undo?.ticket_id === action.ticketId ? null : state.undo,
        sending: plus(state.sending, action.ticketId),
      };
    case 'settled':
      return { ...state, sending: minus(state.sending, action.ticketId) };
    case 'failed': {
      const { ticketId, kind } = action;
      const next = {
        ...state,
        undo: state.undo?.ticket_id === ticketId ? null : state.undo,
        sending: minus(state.sending, ticketId),
        hidden: minus(state.hidden, ticketId),
      };
      // Inzwischen nennt ihn der Server nicht mehr offen: dann ist nichts gescheitert, was jemand wissen müsste.
      if (!isListedOpen(state, ticketId)) return next;
      const failures = new Map(state.failures).set(ticketId, kind);
      return saying({ ...next, failures }, FAILED_SAID[kind]);
    }
  }
}
