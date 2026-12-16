import type { PriceListTerms } from '@fluvo/schemas/operator-price-list';
import { useEffect, useRef, useState } from 'react';
import { usePageHooks } from '../../page-hooks';
import { RETRY_HINT } from '../customers/Failure';
import { loadVersionOn, type VersionOnResult } from './api';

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
export function useDayPrices(initial: DayPrices) {
  const { shout, sessionLost } = usePageHooks();
  const [state, setState] = useState<DayState>({ kind: 'ok', ...initial });
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const show = async (on: string): Promise<void> => {
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    setState({ kind: 'loading' });
    const result = await loadVersionOn(on, controller.signal).catch(UNAVAILABLE);
    if (controller.signal.aborted) return;
    if (result.kind === 'signed-out') {
      sessionLost();
      return;
    }
    if (result.kind === 'ok') {
      setState(result);
      return;
    }
    setState({ kind: 'unavailable', on });
    shout(`${DAY_FAILED} ${RETRY_HINT}`);
  };
  return { state, show };
}
