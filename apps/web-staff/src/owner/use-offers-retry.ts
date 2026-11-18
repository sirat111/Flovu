import { useEffect, useRef, useState } from 'react';
import { LIST_KEY } from './offer-toggle-text';
import type { ReloadOutcome } from './use-offers-load';

// „Erneut versuchen“ der Seite „Angebote“: eine Anfrage zur Zeit, sichtbar und angesagt „Wird geladen…“, jeder
// Fehlschlag wird neu angesagt. Nach Erfolg geht der Fokus auf die Liste (der Knopf verschwindet); nach einem
// Fehlschlag bleibt er, wo er ist. Der Fokus wird erst mit dem Ausgang dieses Versuchs angefordert, so verschiebt ein
// späteres Laden von selbst (zurück online) ihn nicht ungefragt.

export const LOADING = 'Wird geladen…';
export const LOADING_WHY = 'Wird gerade geladen.';
export const LOAD_FAILED = 'Die Angebote laden gerade nicht.';

export function useOffersRetry({
  reload,
  announce,
  onStart,
  requestFocus,
}: {
  readonly reload: () => Promise<ReloadOutcome>;
  readonly announce: (text: string) => void;
  // Ein Versuch ist eine neue Handlung: Hinweise der letzten verschwinden.
  readonly onStart: () => void;
  readonly requestFocus: (key: string) => void;
}) {
  const [retrying, setRetrying] = useState(false);
  // Gilt sofort, noch im selben Tipp; `retrying` kommt erst mit dem nächsten Zeichnen.
  const runningRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const retry = async () => {
    if (runningRef.current) {
      announce(LOADING);
      return;
    }
    runningRef.current = true;
    setRetrying(true);
    onStart();
    announce(LOADING);
    try {
      const outcome = await reload();
      if (!mountedRef.current) return;
      if (outcome.kind === 'ok') requestFocus(LIST_KEY);
      if (outcome.kind === 'failed') announce(LOAD_FAILED);
    } finally {
      runningRef.current = false;
      if (mountedRef.current) setRetrying(false);
    }
  };

  return { retrying, retry };
}
