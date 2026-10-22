import {
  OPEN_STATES,
  type OrderDetail,
  type OrderHistoryResponse,
  type OrderStatus,
} from '@fluvo/schemas';
import type { FailureKind } from '../orders/detail-content';

// Zustände des Detailblatts auf „Heute“: Detail und Verlauf laden getrennt, jeder mit eigenen Aktionen
// (wie das Blatt der Übersicht). Dazu der Hinweis je Endzustand.

export type DetailState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'failed'; readonly failure: FailureKind }
  | { readonly kind: 'ready'; readonly order: OrderDetail };

export type DetailAction =
  | { readonly type: 'retry' }
  | { readonly type: 'not_found' }
  | { readonly type: 'failed'; readonly failure: FailureKind }
  | { readonly type: 'loaded'; readonly order: OrderDetail };

export function detailReducer(_state: DetailState, action: DetailAction): DetailState {
  switch (action.type) {
    case 'retry':
      return { kind: 'loading' };
    case 'not_found':
      return { kind: 'not_found' };
    case 'failed':
      return { kind: 'failed', failure: action.failure };
    case 'loaded':
      return { kind: 'ready', order: action.order };
  }
}

export type HistoryFailure = FailureKind | 'not_found';

export type HistoryState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly failure: HistoryFailure }
  | { readonly kind: 'ready'; readonly history: OrderHistoryResponse };

export type HistoryAction =
  | { readonly type: 'retry' }
  | { readonly type: 'failed'; readonly failure: HistoryFailure }
  | { readonly type: 'loaded'; readonly history: OrderHistoryResponse };

export function historyReducer(_state: HistoryState, action: HistoryAction): HistoryState {
  switch (action.type) {
    case 'retry':
      return { kind: 'loading' };
    case 'failed':
      return { kind: 'failed', failure: action.failure };
    case 'loaded':
      return { kind: 'ready', history: action.history };
  }
}

// Offen heißt: noch nicht beendet — aus der Liste des Schemas, nicht aus einem einzelnen Zustand.
export function isOpen(status: OrderStatus): boolean {
  return OPEN_STATES.includes(status);
}

const DONE_HINT =
  'Erledigt. Ändern geht nur bei offenen Bestellungen; stornieren kann jetzt nur noch der Inhaber, bis zum Tagesabschluss.';

// Hinweis bei einer beendeten Bestellung, für jede Rolle gleich. Die Wortlaute sind eine fachliche
// Vorgabe (je Rolle noch offen), nicht aus dem Prototyp. `Record` über alle Zustände: ein neuer Zustand
// muss hier entschieden werden; offen heißt kein Hinweis (dort steht „In der Übersicht bearbeiten“).
export const ENDED_HINT: Readonly<Record<OrderStatus, string | null>> = {
  received: null,
  delivered: DONE_HINT,
  handed_over: DONE_HINT,
  cancelled: 'Storniert. An dieser Bestellung ist nichts mehr zu ändern.',
  // Aus „Beendet ohne Übergabe“ storniert niemand mehr (Stornorecht im Kern).
  ended_unpaid: 'Beendet ohne Übergabe. An dieser Bestellung ist nichts mehr zu ändern.',
};
