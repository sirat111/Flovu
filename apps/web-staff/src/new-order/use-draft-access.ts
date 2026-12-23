import { useEffect } from 'react';
import { useInOperatorAccess, useTimedRequests, WRITE_LOCK_REASON } from '../operator/write-lock';
import { recheckDelayMs } from './opening-text';
import { usePersonExceptionsAllowed } from './person-exceptions';
import type { OrderPreviewState } from './use-order-preview';

// Was bei der Aufnahme im Betreiber-Zugriff anders ist (ADR 0075): kein Weg auf Papier, kein gemerkter Kunde, die
// Ausnahmen einer Person sind gesperrt.
export function useDraftAccess() {
  const inAccess = useInOperatorAccess();
  const exceptionsAllowed = usePersonExceptionsAllowed();
  return {
    withPaper: !inAccess,
    remembersCustomers: !inAccess,
    exceptionsAllowed,
    exceptionsLock: exceptionsAllowed ? null : WRITE_LOCK_REASON,
  };
}

// Solange geschlossen ist, fragt die Seite wieder: zur genannten Öffnung, sonst gilt der stehende Zettel erst, wenn
// jemand ihn ändert. Der Knopf bliebe gesperrt, obwohl längst geöffnet ist. Im Betreiber-Zugriff fragt nichts im Takt;
// dort fragt erst der Tipp auf das gesperrte „Bestellung anlegen“, und dafür kommt die Nachfrage zurück.
export function useClosedRecheck(
  preview: OrderPreviewState,
  retry: () => void,
  now: () => number,
): (() => void) | null {
  const timedRequests = useTimedRequests();
  const closedAnswer =
    preview.kind === 'ready' && !preview.preview.time.now.open ? preview.preview.time.now : null;
  useEffect(() => {
    if (closedAnswer === null || !timedRequests) return;
    const timer = setTimeout(retry, recheckDelayMs(closedAnswer.reopens_at, now()));
    return () => clearTimeout(timer);
  }, [closedAnswer, retry, now, timedRequests]);
  return timedRequests ? null : retry;
}
