import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { Cents } from '@fluvo/schemas';
import type { CreateOrderOutcome, NewOrderApi } from '../api/new-order';
import { applySendOutcome, submitDraft, type OrderDraft, type SubmitFailure } from './order-draft';

// Anlegen eines Entwurfs über `POST /api/orders`. Der Sendestand lebt im Entwurf (`sending`), nicht in
// dieser Seite: hängt sie aus (anderer Blick, neue Anmeldung), läuft die Anfrage weiter, und ihr Ausgang
// landet über `onDraftUpdate` im Entwurf — angewandt nur, wenn er noch genau in diesem Sendestand ist
// (`applySendOutcome`). Eine zweite Anfrage für denselben Entwurf geht nie hinaus, auch nicht nach dem
// Wiedereinhängen. Rückmeldungen an die Seite (Fokus, abgelaufene Sitzung) nur, solange sie eingehängt
// ist (sie hängt je Eingabe neu ein: zeigt sie eine andere, ist diese ausgehängt). Handler und Entwurf
// aus Refs, nachgezogen per `useLayoutEffect` (Latest-Ref-Muster): `send` ist über Renders stabil und
// liest nach jedem `await` nur aus Refs.

interface CreateOrderHandlers {
  // Senden beginnen: `true` nur, wenn der Entwurf noch `expected` war; erst dann geht die Anfrage hinaus.
  readonly onBeginSend: (id: string, expected: OrderDraft, sending: OrderDraft) => boolean;
  readonly onDraftUpdate: (id: string, change: (draft: OrderDraft) => OrderDraft) => void;
  readonly onSessionExpired: () => void;
  // Nach dem Ausgang, solange die Seite eingehängt ist (Fokus vormerken). `draft`: der Stand danach.
  readonly onOutcome: (outcome: CreateOrderOutcome, draft: OrderDraft) => void;
}

export function useCreateOrder(
  api: NewOrderApi,
  draft: OrderDraft,
  handlers: CreateOrderHandlers,
): (submittedTotal: Cents | null) => SubmitFailure | 'stale' | null {
  const draftRef = useRef(draft);
  const handlersRef = useRef(handlers);
  const apiRef = useRef(api);
  useLayoutEffect(() => {
    draftRef.current = draft;
    handlersRef.current = handlers;
    apiRef.current = api;
  });
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  return useCallback((submittedTotal: Cents | null): SubmitFailure | 'stale' | null => {
    const expected = draftRef.current;
    const submitted = submitDraft(expected, submittedTotal);
    if (!submitted.ok) return submitted.reason;
    const { draft: sending, body } = submitted;
    // Der Speicher entscheidet synchron: nur wenn dort noch genau dieser Stand liegt, wird gesendet.
    // `stale`: der Entwurf beim Aufrufer ist nicht mehr dieser Stand; nichts ging hinaus.
    if (!handlersRef.current.onBeginSend(expected.id, expected, sending)) return 'stale';
    // Sofort nachziehen: ein zweiter Tipp vor dem nächsten Zeichnen sieht schon `sending`.
    draftRef.current = sending;
    void (async () => {
      let outcome: CreateOrderOutcome;
      try {
        outcome = await apiRef.current.createOrder(body);
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, ist der Ausgang offen.
        outcome = { status: 'unclear' };
      }
      const after = applySendOutcome(sending, body, outcome);
      handlersRef.current.onDraftUpdate(sending.id, (current) =>
        applySendOutcome(current, body, outcome),
      );
      // Abgelaufen meldet auch eine ausgehängte Seite (andere Eingabe, andere Ansicht); ob das noch
      // jemanden angeht, entscheidet der Aufrufer (die Hülle, solange sie steht). Den Fokus nur, solange
      // die Seite eingehängt ist.
      if (outcome.status === 'session_expired') handlersRef.current.onSessionExpired();
      if (!mountedRef.current) return;
      handlersRef.current.onOutcome(outcome, after);
    })();
    return null;
  }, []);
}
