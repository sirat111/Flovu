import { useCallback, useEffect, useRef, useState } from 'react';
import { renderKeepingFocus } from '../../keep-focus';
import { usePageHooks } from '../../page-hooks';
import { STALE, type Stale } from './Failure';

// Lädt beim Anzeigen und auf „Erneut versuchen“. Ein Ergebnis `signed-out` geht an die App, die zur Anmeldung
// wechselt; `unavailable` wird je Versuch einmal angesagt. Ein unerwarteter Fehler sagt so wenig wie ein Netzfehler.
// Für ein anderes Ziel wird die Seite neu eingehängt (`key`), statt hier den Stand zurückzusetzen. `load` und
// `unavailable` müssen über die Lebenszeit der Seite dieselben bleiben (Modulkonstante oder `useCallback`): Jeder
// Wechsel lädt neu. `refresh` lädt still nach: Der alte Stand bleibt stehen, bis der neue da ist, und mit ihm, was jemand
// darin tippt. Kommt keiner, ist der alte `stale`, und die Seite sagt es (`StaleNote`).
const LOADING = { kind: 'loading' } as const;

export function useLoaded<T extends { readonly kind: string }>(
  load: (signal: AbortSignal) => Promise<T>,
  unavailable: T,
  failureText: string,
): {
  readonly state: T | typeof LOADING;
  readonly stale: Stale;
  readonly retry: () => void;
  readonly refresh: () => void;
} {
  // Immer die aktuellen Rückrufe der Hülle, ohne dass ein neuer Rückruf das Laden neu anstößt.
  const hooks = usePageHooks();
  const latestHooks = useRef(hooks);
  useEffect(() => {
    latestHooks.current = hooks;
  }, [hooks]);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<T | typeof LOADING>(LOADING);
  const [stale, setStale] = useState<Stale>('no');
  // `loaded`: Es steht schon etwas da, das den Fehlschlag eines weiteren Versuchs überlebt. `quiet`: Den laufenden Versuch
  // hat ein Speichern ausgelöst, kein Mensch.
  const known = useRef({ loaded: false, stale: false, quiet: false });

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
        const { say, shout, focusHeading } = latestHooks.current;
        const failed = result.kind === unavailable.kind;
        if (failed && known.current.loaded) {
          known.current.stale = true;
          setStale('yes');
          say(`${STALE.title} ${STALE.text}`);
          return;
        }
        const { stale: recovered, quiet } = known.current;
        known.current = { loaded: !failed, stale: false, quiet };
        renderKeepingFocus(() => {
          setState(result);
          setStale('no');
        }, focusHeading);
        if (recovered) say(STALE.recovered);
        // Nach einem Speichern höflich: Die Meldung über das Speichern selbst ist wichtiger und käme sonst nicht zu Ende.
        if (failed) (quiet ? say : shout)(failureText);
      });
    return () => controller.abort();
  }, [load, attempt, unavailable, failureText]);

  const again = useCallback((quiet: boolean): void => {
    known.current.quiet = quiet;
    setAttempt((n) => n + 1);
  }, []);
  const retry = useCallback(() => {
    if (known.current.loaded) {
      // Der Hinweis gilt, bis der neue Stand da ist; sein Knopf behält so lange den Fokus.
      setStale('loading');
    } else {
      // Der Knopf verschwindet mit der Meldung; der Fokus geht deshalb an die Überschrift der Seite.
      latestHooks.current.focusHeading();
      setState(LOADING);
    }
    again(false);
  }, [again]);
  const refresh = useCallback(() => again(true), [again]);
  return { state, stale, retry, refresh };
}
