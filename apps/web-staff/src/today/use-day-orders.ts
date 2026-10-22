import { useCallback, useEffect, useReducer, useRef } from 'react';
import type { DayOrdersResponse } from '@fluvo/schemas';
import type { DayOrdersApi } from '../api/orders';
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
}

export type DayViewState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly failure: LoadFailureKind }
  | {
      readonly kind: 'ready';
      readonly list: DayOrdersResponse;
      readonly loadedAt: Date;
      // Zählt jedes erfolgreiche Laden: woran eine laufende Suche merkt, dass die Liste neu ist.
      readonly generation: number;
      readonly reloading: boolean;
      // Ob das laufende Neuladen aus einer Handlung kommt (dann wird sein Ergebnis angesagt).
      readonly reloadAnnounced: boolean;
      readonly reloadFailure: LoadFailureKind | null;
      readonly outcome: ReloadOutcome | null;
    };

type Action =
  | { readonly type: 'reload'; readonly announce: boolean }
  | { readonly type: 'loaded'; readonly list: DayOrdersResponse; readonly at: Date }
  | { readonly type: 'failed'; readonly failure: LoadFailureKind };

function nextOutcome(
  state: Extract<DayViewState, { kind: 'ready' }>,
  kind: ReloadOutcome['kind'],
): ReloadOutcome {
  return { kind, announce: state.reloadAnnounced, id: (state.outcome?.id ?? 0) + 1 };
}

function reducer(state: DayViewState, action: Action): DayViewState {
  switch (action.type) {
    case 'reload':
      // Eine geladene Liste bleibt beim Neuladen stehen; ein Fehler weicht dem Laden-Zustand.
      return state.kind === 'ready'
        ? { ...state, reloading: true, reloadAnnounced: action.announce }
        : { kind: 'loading' };
    case 'loaded':
      return {
        kind: 'ready',
        list: action.list,
        loadedAt: action.at,
        generation: state.kind === 'ready' ? state.generation + 1 : 1,
        reloading: false,
        reloadAnnounced: false,
        reloadFailure: null,
        outcome: state.kind === 'ready' ? nextOutcome(state, 'refreshed') : null,
      };
    case 'failed':
      if (state.kind !== 'ready') return { kind: 'failed', failure: action.failure };
      return {
        ...state,
        reloading: false,
        reloadAnnounced: false,
        reloadFailure: action.failure,
        outcome: nextOutcome(state, 'failed'),
      };
  }
}

const systemClock = (): Date => new Date();

export function useDayOrders(
  api: DayOrdersApi,
  onSessionExpired: () => void,
  now: () => Date = systemClock,
): { readonly state: DayViewState; readonly reload: (announce: boolean) => void } {
  const [state, dispatch] = useReducer(reducer, { kind: 'loading' });
  const inFlightRef = useRef(false);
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
        // Die Seite bleibt im Laden-Zustand: der Aufrufer zeigt die Anmeldung und baut sie ab. Dass es
        // nur einmal nach oben geht, sichert der Aufrufer (Liste und Suche melden über denselben Weg).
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

  const reload = useCallback(
    (announce: boolean) => {
      if (inFlightRef.current) return;
      dispatch({ type: 'reload', announce });
      void fetchDay();
    },
    [fetchDay],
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
