import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { NewOrderApi } from '../api/new-order';
import { toLoadFailure } from '../today/load-failure';
import type { PlacesState } from './DeliveryFields';
import type { MenuState } from './MenuPanel';

// Karte und Orte des Liefergebiets, je Seite einmal geladen. Eigene Datei, weil auch das Blatt der Rückruf-Zettel sie
// braucht: Es gehört zum Start, die Seite „Neue Bestellung“ nicht.

export function useMenu(api: NewOrderApi, onSessionExpired: () => void) {
  const [state, setState] = useState<MenuState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const onExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);

  useEffect(() => {
    let current = true;
    void (async () => {
      let next: MenuState;
      try {
        const result = await api.getMenu();
        if (result.status === 'ok') next = { kind: 'ready', menu: result.menu };
        else if (result.status === 'session_expired') next = { kind: 'expired' };
        else next = { kind: 'failed', failure: toLoadFailure(result.status) };
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, gilt die Karte als nicht geladen.
        next = { kind: 'failed', failure: 'error' };
      }
      if (!current) return;
      if (next.kind === 'expired') onExpiredRef.current();
      setState(next);
    })();
    return () => {
      current = false;
    };
  }, [api, attempt]);

  const retry = () => {
    setState({ kind: 'loading' });
    setAttempt((n) => n + 1);
  };
  return { state, retry };
}

// Orte des Liefergebiets, einmal je Seite geladen (wie die Karte); ohne Orte keine Ortswahl.
export function usePlaces(api: NewOrderApi, onSessionExpired: () => void) {
  const [state, setState] = useState<PlacesState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const onExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);

  useEffect(() => {
    let current = true;
    void (async () => {
      let next: PlacesState;
      try {
        const result = await api.getDeliveryPlaces();
        if (result.status === 'ok') {
          next = { kind: 'ready', places: result.places, incompleteCount: result.incompleteCount };
        } else if (result.status === 'session_expired') next = { kind: 'expired' };
        else next = { kind: 'failed', failure: toLoadFailure(result.status) };
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, gelten die Orte als nicht geladen.
        next = { kind: 'failed', failure: 'error' };
      }
      if (!current) return;
      if (next.kind === 'expired') onExpiredRef.current();
      setState(next);
    })();
    return () => {
      current = false;
    };
  }, [api, attempt]);

  const retry = useCallback(() => {
    setState({ kind: 'loading' });
    setAttempt((n) => n + 1);
  }, []);
  return useMemo(() => ({ state, retry }), [state, retry]);
}
