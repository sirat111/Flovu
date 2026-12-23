import { useCallback, useLayoutEffect, useRef } from 'react';
import { personExceptionsOf, type Cents, type PersonException } from '@fluvo/schemas';
import type { CreateOrderOutcome, NewOrderApi } from '../api/new-order';
import type { ConnectionStatus } from '../connectivity/connectivity';
import {
  applySendOutcome,
  submitDraft,
  type OrderDraft,
  type SubmitFailure,
  type SubmitOptions,
} from './order-draft';

// Anlegen eines Entwurfs über `POST /api/orders`. Der Sendestand lebt im Entwurf (`sending`), nicht
// in dieser Seite: hängt sie aus (anderer Blick, neue Anmeldung), läuft die Anfrage weiter, und ihr
// Ausgang landet über `onDraftUpdate` im Entwurf — angewandt nur, wenn er noch genau in diesem
// Sendestand ist (`applySendOutcome`). Eine zweite Anfrage für denselben Entwurf geht nie hinaus,
// auch nicht nach dem Wiedereinhängen. Wohin danach der Fokus geht, leitet die gerade eingehängte
// Seite aus dem Entwurf ab — gleich, welche Seite die Anfrage abgeschickt hat. Handler und Entwurf
// aus Refs, nachgezogen per `useLayoutEffect` (Latest-Ref-Muster): `send` ist über Renders stabil
// und liest nach jedem `await` nur aus Refs.

interface CreateOrderHandlers {
  // Senden beginnen: `true` nur, wenn der Entwurf noch `expected` war; erst dann geht die Anfrage hinaus.
  readonly onBeginSend: (id: string, expected: OrderDraft, sending: OrderDraft) => boolean;
  readonly onDraftUpdate: (id: string, change: (draft: OrderDraft) => OrderDraft) => void;
  readonly onSessionExpired: () => void;
  // Nur online geht eine Anlage hinaus; sonst bleibt der Entwurf änderbar (ADR 0013: auf Papier).
  readonly connection: ConnectionStatus;
  // Ob die Anfrage Ausnahmen einer Person des Restaurants tragen darf (`person-exceptions.ts`).
  readonly exceptionsAllowed: boolean;
}

// Warum nichts hinausging; `exceptions`: Die fertige Anfrage trüge Ausnahmen, die hier niemand geben darf.
export type SendRefusal =
  SubmitFailure | 'stale' | 'offline' | { readonly exceptions: readonly PersonException[] };

export function useCreateOrder(
  api: NewOrderApi,
  draft: OrderDraft,
  handlers: CreateOrderHandlers,
): (submittedTotal: Cents | null, options?: SubmitOptions) => SendRefusal | null {
  const draftRef = useRef(draft);
  const handlersRef = useRef(handlers);
  const apiRef = useRef(api);
  useLayoutEffect(() => {
    draftRef.current = draft;
    handlersRef.current = handlers;
    apiRef.current = api;
  });
  return useCallback(
    (submittedTotal: Cents | null, options: SubmitOptions = {}): SendRefusal | null => {
      // Ohne gesicherte Verbindung (offline oder in der Prüfung) geht nichts hinaus und nichts wird
      // gesperrt — gleich, wer sendet.
      if (handlersRef.current.connection !== 'online') return 'offline';
      const expected = draftRef.current;
      const submitted = submitDraft(expected, submittedTotal, options);
      if (!submitted.ok) return submitted.reason;
      const { draft: sending, body } = submitted;
      // Die letzte Schranke liest die fertige Anfrage mit derselben Regel wie der Server.
      const exceptions = personExceptionsOf(body);
      if (!handlersRef.current.exceptionsAllowed && exceptions.length > 0) return { exceptions };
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
        handlersRef.current.onDraftUpdate(sending.id, (current) =>
          applySendOutcome(current, body, outcome),
        );
        // Abgelaufen meldet auch eine ausgehängte Seite (andere Eingabe, andere Ansicht); ob das noch
        // jemanden angeht, entscheidet der Aufrufer (die Hülle, solange sie steht).
        if (outcome.status === 'session_expired') handlersRef.current.onSessionExpired();
      })();
      return null;
    },
    [],
  );
}
