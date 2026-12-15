import { useCallback, useEffect, useRef, useState } from 'react';
import { usePageHooks } from '../../page-hooks';

// Lädt beim Anzeigen und auf „Erneut versuchen“. Ein Ergebnis `signed-out` geht an die App, die zur Anmeldung
// wechselt; `unavailable` wird je Versuch einmal angesagt. Ein unerwarteter Fehler sagt so wenig wie ein Netzfehler.
// Für ein anderes Ziel wird die Seite neu eingehängt (`key`), statt hier den Stand zurückzusetzen. `load` und
// `unavailable` müssen über die Lebenszeit der Seite dieselben bleiben (Modulkonstante oder `useCallback`): Jeder
// Wechsel lädt neu.
const LOADING = { kind: 'loading' } as const;

export function useLoaded<T extends { readonly kind: string }>(
  load: (signal: AbortSignal) => Promise<T>,
  unavailable: T,
  failureText: string,
): { readonly state: T | typeof LOADING; readonly retry: () => void } {
  // Immer die aktuellen Rückrufe der Hülle, ohne dass ein neuer Rückruf das Laden neu anstößt.
  const hooks = usePageHooks();
  const latestHooks = useRef(hooks);
  useEffect(() => {
    latestHooks.current = hooks;
  }, [hooks]);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<T | typeof LOADING>(LOADING);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal)
      .catch(() => unavailable)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.kind === 'signed-out') {
          latestHooks.current.sessionLost();
          return;
        }
        setState(result);
        if (result.kind === unavailable.kind) latestHooks.current.shout(failureText);
      });
    return () => controller.abort();
  }, [load, attempt, unavailable, failureText]);

  const retry = useCallback(() => {
    // Der Knopf verschwindet mit der Meldung; der Fokus geht deshalb an die Überschrift der Seite.
    latestHooks.current.focusHeading();
    setState(LOADING);
    setAttempt((n) => n + 1);
  }, []);
  return { state, retry };
}
