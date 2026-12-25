import type { PriceListTerms } from '@fluvo/schemas/operator-price-list';
import { useCallback, useEffect, useRef, useState } from 'react';
import { renderKeepingFocus } from '../../keep-focus';
import { usePageHooks } from '../../page-hooks';
import { RETRY_HINT } from '../customers/Failure';
import { loadVersionOn, type PriceListResult, type VersionOnResult } from './api';

export const DAY_FAILED = 'Die Preise am Stichtag sind gerade nicht verfügbar.';

// Was für einen Stichtag dasteht: die Fassung, die der Server für `on` genannt hat, oder keine.
export interface DayPrices {
  readonly on: string;
  readonly version: PriceListTerms | null;
}

export type DayState =
  | ({ readonly kind: 'ok' } & DayPrices)
  | { readonly kind: 'loading' }
  | { readonly kind: 'unavailable'; readonly on: string };

const UNAVAILABLE: () => VersionOnResult = () => ({ kind: 'unavailable' });

// Fragt den Server nach der Fassung eines Stichtags. Eine neue Frage bricht die laufende ab, und eine abgebrochene
// zeigt nie mehr etwas an: Eine späte Antwort kann die neuere also nicht überschreiben.
// `list` ist die Preisliste daneben; jede neu geladene fragt auch hier neu.
export function useDayPrices(initial: DayPrices, list: PriceListResult) {
  const { say, shout, sessionLost, focusHeading } = usePageHooks();
  const [state, setState] = useState<DayState>({ kind: 'ok', ...initial });
  const running = useRef<AbortController | null>(null);
  // Der Tag, nach dem zuletzt gefragt wurde.
  const [asked, setAsked] = useState(initial.on);
  useEffect(() => () => running.current?.abort(), []);

  const ask = useCallback(
    async (on: string, announce: (text: string) => void): Promise<void> => {
      running.current?.abort();
      const controller = new AbortController();
      running.current = controller;
      const result = await loadVersionOn(on, controller.signal).catch(UNAVAILABLE);
      if (controller.signal.aborted) return;
      if (result.kind === 'signed-out') {
        sessionLost();
        return;
      }
      const next: DayState = result.kind === 'ok' ? result : { kind: 'unavailable', on };
      renderKeepingFocus(() => setState(next), focusHeading);
      if (next.kind === 'unavailable') announce(`${DAY_FAILED} ${RETRY_HINT}`);
    },
    [sessionLost, focusHeading],
  );

  // Still: Die alten Preise bleiben stehen, bis die Antwort da ist. Bleibt sie aus, geht eine Meldung über das Speichern vor;
  // deshalb höflich.
  const shownList = useRef(list);
  useEffect(() => {
    if (shownList.current === list) return;
    shownList.current = list;
    void ask(asked, say);
  }, [list, ask, asked, say]);

  const show = (on: string): void => {
    setAsked(on);
    setState({ kind: 'loading' });
    void ask(on, shout);
  };
  return { state, asked, show };
}
