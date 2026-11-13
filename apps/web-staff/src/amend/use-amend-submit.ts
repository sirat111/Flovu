import { useRef, type RefObject } from 'react';
import { OPEN_STATES, type AmendOrderBody, type OrderDetail } from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';
import type { AmendOrderOutcome, GetOrderDetailResult } from '../api/orders';
import { INVISIBLE_CHAR_TEXT } from '../orders/format';
import type { AddressFieldErrors } from '../new-order/DeliveryFields';
import { placeSentence } from '../new-order/delivery-format';
import type { useMenu, usePlaces } from '../new-order/NewOrderPage';
import {
  addressFieldOfPath,
  type AddressErrorField,
  type DraftStep,
} from '../new-order/order-draft';
import {
  ADDRESS_MISSING_TEXT,
  ZONE_TO_CHOOSE_TEXT,
  applyAmendOutcome,
  beginAmendSend,
  closeAmendTicket,
  createAmendTicket,
  hasUnsavedChange,
  type AmendRejection,
  type AmendTicket,
} from './amend-ticket';
import type { useAmendPreview } from './use-amend-preview';
import type { FocusTarget } from './use-amend-focus';

// Speichern, Erneut-Lesen und jedes Verlassen der Ansicht „Bestellung ändern“. Die Handler entstehen bei jedem
// Zeichnen neu und lesen, was sie nach einem `await` brauchen, aus der Ref des Zettels oder dem Stand des
// Zeichnens, in dem getippt wurde.

// Was der Server nach einer fremden Änderung liest; steht nur daneben, solange der eigene Zettel gilt.
export type LatestRead =
  { readonly kind: 'ok'; readonly order: OrderDetail } | { readonly kind: 'failed' };

export const CURRENT_UNREADABLE_TEXT = 'Stand gerade nicht abrufbar. Erneut versuchen.';

export function addressErrorsOf(rejection: AmendRejection | null): AddressFieldErrors {
  if (rejection === null) return {};
  const errors: Partial<Record<AddressErrorField, string>> = {};
  if (rejection.error === 'outside_delivery_area' || rejection.error === 'delivery_unavailable') {
    errors.place = placeSentence(rejection.error);
  }
  for (const path of rejection.paths) {
    const field = addressFieldOfPath(path);
    if (field !== undefined) errors[field] = INVISIBLE_CHAR_TEXT;
  }
  return errors;
}

export interface AmendSubmitInput {
  readonly api: NewOrderApi;
  // Der Stand, auf dem der Zettel beruht.
  readonly order: OrderDetail;
  readonly menuState: ReturnType<typeof useMenu>;
  readonly places: ReturnType<typeof usePlaces>;
  readonly preview: ReturnType<typeof useAmendPreview>;
  readonly ticketRef: RefObject<AmendTicket>;
  readonly setTicket: (next: AmendTicket) => void;
  readonly setOrder: (order: OrderDetail) => void;
  readonly setLatest: (latest: LatestRead | null) => void;
  readonly setNotice: (notice: string | null) => void;
  readonly openDiscard: (sheet: 'discard') => void;
  readonly say: (text: string) => void;
  readonly pendingFocusRef: RefObject<FocusTarget | null>;
  // Warum Speichern gerade nicht geht; `null`: Es geht.
  readonly block: string | null;
  readonly step: DraftStep;
  readonly goToStep: (step: DraftStep, focus: FocusTarget) => void;
  readonly connectionReason: string | null;
  readonly onSessionExpired: () => void;
  readonly onSend: (body: AmendOrderBody) => Promise<AmendOrderOutcome | null>;
  readonly onLeave: () => void;
  readonly onDone: () => void;
  readonly onShowAreaChoice: () => void;
}

export function useAmendSubmit(input: AmendSubmitInput) {
  const { ticketRef, setTicket, say, pendingFocusRef, onDone, onLeave, onShowAreaChoice } = input;

  // Was jetzt gilt, vom Server. Ist die Bestellung nicht mehr offen, gibt es nichts mehr zu speichern.
  const readCurrent = async (): Promise<OrderDetail | null> => {
    let result: GetOrderDetailResult;
    try {
      result = await input.api.getOrderDetail(input.order.id);
    } catch {
      // Die API wirft vertragsgemäß nicht; tut sie es doch, gilt der Stand als nicht abrufbar.
      result = { status: 'error' };
    }
    if (result.status === 'session_expired') {
      input.onSessionExpired();
      return null;
    }
    if (
      result.status === 'not_found' ||
      (result.status === 'ok' && !OPEN_STATES.includes(result.order.status))
    ) {
      setTicket(closeAmendTicket(ticketRef.current));
      return null;
    }
    if (result.status !== 'ok') {
      input.setLatest({ kind: 'failed' });
      say(CURRENT_UNREADABLE_TEXT);
      return null;
    }
    input.setLatest({ kind: 'ok', order: result.order });
    return result.order;
  };

  // Nur auf ausdrücklichen Tipp: Der Zettel entsteht neu aus dem aktuellen Stand, die eigene Eingabe geht.
  const loadCurrent = async () => {
    const fresh = await readCurrent();
    const { menuState, places } = input;
    if (fresh === null || menuState.state.kind !== 'ready') return;
    input.setOrder(fresh);
    input.setLatest(null);
    input.setNotice(null);
    setTicket(
      createAmendTicket(
        fresh,
        menuState.state.menu,
        places.state.kind === 'ready' ? places.state.places : null,
      ),
    );
    say('Aktueller Stand geladen.');
    pendingFocusRef.current = 'ticket';
  };

  const send = async (key: string) => {
    const begun = beginAmendSend(ticketRef.current, key);
    if (begun === null) return;
    setTicket(begun.ticket);
    say('Änderung wird gespeichert …');
    const outcome = await input.onSend(begun.body);
    // Nichts ging hinaus: Wie bei einer abgelaufenen Sitzung gilt der Stand vor dem Senden weiter.
    const next = applyAmendOutcome(
      ticketRef.current,
      begun.body,
      outcome ?? { status: 'session_expired' },
    );
    setTicket(next);
    if (next.submission.kind === 'locked') pendingFocusRef.current = 'retry';
    if (next.submission.kind === 'stale') {
      pendingFocusRef.current = 'retry';
      void readCurrent();
    }
    if (next.submission.kind === 'editing' && next.submission.rejection !== null) {
      // Die Karte kann sich geändert haben: Die Vorschau sagt danach, welche Position es ist.
      input.preview.retry();
      pendingFocusRef.current =
        addressErrorsOf(next.submission.rejection).place !== undefined ? 'address' : 'save';
    }
  };

  const onSave = () => {
    if (ticketRef.current.submission.kind !== 'editing') return;
    const { block } = input;
    if (block !== null) {
      say(block);
      // Die fehlende Adresse steht im anderen Schritt: dorthin, sonst hülfe der Tipp nicht weiter.
      if (
        (block === ADDRESS_MISSING_TEXT || block === ZONE_TO_CHOOSE_TEXT) &&
        input.step === 'items'
      ) {
        input.goToStep('customer', 'address');
      }
      return;
    }
    void send(crypto.randomUUID());
  };

  const retry = () => {
    if (input.connectionReason !== null) {
      say(input.connectionReason);
      return;
    }
    // `key` wird im gesperrten Zettel nicht gebraucht: Es geht derselbe Body hinaus.
    void send('');
  };

  // Wohin „Verwerfen“ führt; jede Rückfrage setzt es beim Öffnen neu.
  const discardToChoiceRef = useRef(false);
  const askDiscard = (toChoice: boolean) => {
    discardToChoiceRef.current = toChoice;
    input.openDiscard('discard');
  };

  // „Abbrechen“, „Übersicht“ und Logo: ohne etwas Ungespeichertes sofort, sonst mit Rückfrage. Läuft die Anfrage,
  // bleibt die Ansicht stehen, bis die Antwort da ist. Das Logo führt danach zur Bereichswahl (ADR 0050).
  const askLeave = (toChoice: boolean) => {
    const current = ticketRef.current;
    if (current.submission.kind === 'sending') {
      say('Bitte warten, die Änderung wird gespeichert.');
      return;
    }
    if (current.submission.kind === 'saved') {
      onDone();
      if (toChoice) onShowAreaChoice();
      return;
    }
    if (hasUnsavedChange(current)) {
      askDiscard(toChoice);
      return;
    }
    onLeave();
    if (toChoice) onShowAreaChoice();
  };

  return { loadCurrent, onSave, retry, askDiscard, askLeave, discardToChoiceRef };
}
