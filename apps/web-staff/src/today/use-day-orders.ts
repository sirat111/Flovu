import { useCallback, useEffect, useReducer, useRef } from 'react';
import type { DayOrdersResponse } from '@fluvo/schemas';
import type { DayOrdersApi } from '../api/orders';
import type { ReloadStamp } from '../connectivity/page-reload';
import type { LoadFailureKind } from '../orders/OverviewNotes';
import { toLoadFailure } from './load-failure';

// Laden der Tagesliste wie die Übersicht: beim Öffnen, auf Knopfdruck und wenn die Seite wieder
// sichtbar wird — nie, solange schon ein Abruf läuft, und ohne Dauer-Polling. Nur das Ergebnis des
// jüngsten Abrufs zählt; eine abgelaufene Sitzung geht nach oben.
//
// Nur das erste Laden zeigt eine Fehlerfläche. Scheitert ein Neuladen, bleibt die geladene Liste stehen
// und trägt den Fehler samt dem Zeitpunkt, an dem sie zuletzt geladen wurde (Uhr hereingereicht).

export interface ReloadOutcome {
  readonly kind: 'refreshed' | 'failed';
  // Aus einer Handlung (Knopf): nur dann wird das Ergebnis angesagt.
  readonly announce: boolean;
  // Wächst mit jedem Ergebnis, damit eine gleiche Ansage erneut hörbar wird.
  readonly id: number;
  // Stempel des Abrufs (`connectivity/page-reload`): ob die Seite ein Scheitern selbst ansagt.
  readonly stamp: ReloadStamp;
}

// `stamp`: Stempel des jüngsten Abrufs (beim Auslösen), in jedem Zustand.
export type DayViewState =
  | { readonly kind: 'loading'; readonly stamp: ReloadStamp }
  // Die Sitzung ist abgelaufen, bevor eine Liste stand: nichts mehr zu zeigen.
  | { readonly kind: 'expired'; readonly stamp: ReloadStamp }
  | { readonly kind: 'failed'; readonly failure: LoadFailureKind; readonly stamp: ReloadStamp }
  | {
      readonly kind: 'ready';
      readonly list: DayOrdersResponse;
      // Anzahl der nicht anzeigbaren Bestellungen im Laden davor: Angesagt wird nur eine Änderung.
      readonly incompleteBefore: number;
      readonly loadedAt: Date;
      // Zählt jedes erfolgreiche Laden: woran eine laufende Suche merkt, dass die Liste neu ist.
      readonly generation: number;
      readonly reloading: boolean;
      // Ob das laufende Neuladen aus einer Handlung kommt (dann wird sein Ergebnis angesagt).
      readonly reloadAnnounced: boolean;
      readonly stamp: ReloadStamp;
      readonly reloadFailure: LoadFailureKind | null;
      readonly outcome: ReloadOutcome | null;
    };

type Action =
  | { readonly type: 'reload'; readonly announce: boolean; readonly stamp: ReloadStamp }
  | { readonly type: 'loaded'; readonly list: DayOrdersResponse; readonly at: Date }
  | { readonly type: 'failed'; readonly failure: LoadFailureKind }
  // Die Sitzung ist abgelaufen: das Laden endet, der Aufrufer zeigt die Anmeldung.
  | { readonly type: 'expired' };

function nextOutcome(
  state: Extract<DayViewState, { kind: 'ready' }>,
  kind: ReloadOutcome['kind'],
): ReloadOutcome {
  return {
    kind,
    announce: state.reloadAnnounced,
    id: (state.outcome?.id ?? 0) + 1,
    stamp: state.stamp,
  };
}

function reducer(state: DayViewState, action: Action): DayViewState {
  switch (action.type) {
    case 'reload':
      // Eine geladene Liste bleibt beim Neuladen stehen; ein Fehler weicht dem Laden-Zustand.
      return state.kind === 'ready'
        ? { ...state, reloading: true, reloadAnnounced: action.announce, stamp: action.stamp }
        : { kind: 'loading', stamp: action.stamp };
    case 'loaded':
      return {
        kind: 'ready',
        list: action.list,
        incompleteBefore: state.kind === 'ready' ? state.list.incomplete.length : 0,
        loadedAt: action.at,
        generation: state.kind === 'ready' ? state.generation + 1 : 1,
        reloading: false,
        reloadAnnounced: false,
        stamp: state.stamp,
        reloadFailure: null,
        outcome: state.kind === 'ready' ? nextOutcome(state, 'refreshed') : null,
      };
    case 'failed':
      if (state.kind !== 'ready') {
        return { kind: 'failed', failure: action.failure, stamp: state.stamp };
      }
      return {
        ...state,
        reloading: false,
        reloadAnnounced: false,
        reloadFailure: action.failure,
        outcome: nextOutcome(state, 'failed'),
      };
    case 'expired':
      return state.kind === 'ready'
        ? { ...state, reloading: false, reloadAnnounced: false }
        : { kind: 'expired', stamp: state.stamp };
  }
}

const systemClock = (): Date => new Date();
const NO_CHANGES: ReloadStamp = { count: 0, backCount: 0 };

// `stamp`: der jetzige Stand der Verbindungswechsel (`connectivity/page-reload`); jeder Abruf merkt
// ihn sich beim Auslösen. `reload(announce, overtake)`: `overtake` verwirft einen laufenden Abruf.
export function useDayOrders(
  api: DayOrdersApi,
  onSessionExpired: () => void,
  now: () => Date = systemClock,
  stamp: ReloadStamp = NO_CHANGES,
): {
  readonly state: DayViewState;
  readonly reload: (announce: boolean, overtake?: boolean) => void;
} {
  const [state, dispatch] = useReducer(reducer, stamp, (initial): DayViewState => ({
    kind: 'loading',
    stamp: initial,
  }));
  const inFlightRef = useRef(false);
  // Nach dem Sitzungsende wird nicht mehr geladen.
  const expiredRef = useRef(false);
  const requestRef = useRef(0);
  const mountedRef = useRef(true);
  // Immer der aktuelle Rückruf und die aktuelle Uhr, ohne dass sie das Laden neu anstoßen.
  const onExpiredRef = useRef(onSessionExpired);
  const nowRef = useRef(now);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
    nowRef.current = now;
  }, [onSessionExpired, now]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchDay = useCallback(async () => {
    requestRef.current += 1;
    const request = requestRef.current;
    inFlightRef.current = true;
    // Abgebaut oder überholt: das Ergebnis zählt nicht mehr — auch keine abgelaufene Sitzung, denn
    // wer abbaut, hat die Seite schon verlassen.
    const current = () => mountedRef.current && request === requestRef.current;
    try {
      const result = await api.listDayOrders();
      if (!current()) return;
      if (result.status === 'ok') {
        dispatch({ type: 'loaded', list: result.list, at: nowRef.current() });
      } else if (result.status === 'session_expired') {
        // Das Laden endet; der Aufrufer zeigt die Anmeldung und baut die Seite ab. Dass es nur einmal
        // nach oben geht, sichert der Aufrufer (Liste und Suche melden über denselben Weg).
        expiredRef.current = true;
        dispatch({ type: 'expired' });
        onExpiredRef.current();
      } else {
        dispatch({ type: 'failed', failure: toLoadFailure(result.status) });
      }
    } catch {
      // Die API wirft vertragsgemäß nicht; tut sie es doch, bleibt die Seite nicht im Laden hängen.
      if (current()) dispatch({ type: 'failed', failure: 'error' });
    } finally {
      if (request === requestRef.current) inFlightRef.current = false;
    }
  }, [api]);

  const { count, backCount } = stamp;
  const reload = useCallback(
    (announce: boolean, overtake = false) => {
      if (expiredRef.current || (inFlightRef.current && !overtake)) return;
      dispatch({ type: 'reload', announce, stamp: { count, backCount } });
      void fetchDay();
    },
    [fetchDay, count, backCount],
  );

  // Erstes Laden (und neu, wenn die API wechselt): der Anfangszustand ist schon „lädt“.
  useEffect(() => {
    void fetchDay();
  }, [fetchDay]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') reload(false);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [reload]);

  return { state, reload };
}
