import { useCallback, useEffect, useRef, useState } from 'react';
import type { MenuItemSuggestion } from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';
import type { LoadFailureKind } from '../orders/OverviewNotes';
import { toLoadFailure } from '../today/load-failure';

// Artikelsuche der Seite „Neue Bestellung“ (`POST /api/menu/search`): nach `delayMs` Ruhe geht der
// zuletzt getippte Begriff (ohne Rand-Leerraum) hinaus — wie die Vorschau mit Tipp-Pause und Fassung:
// die Fassung ist der Begriff selbst, eine späte Antwort auf einen älteren wird verworfen. Ein leerer
// Begriff fragt nicht. Bremst der Server (429; die Frist hält das API-Objekt), geht bis zum Ablauf keine
// Suche hinaus; danach fragt der Hook genau einmal für den stehenden Begriff. Nach einem Fehler fragt
// `retry` sofort. Der Begriff lebt nur hier im Speicher, nie in Adresse, Konsole oder Browser-Speicher.

export type MenuSearchState =
  | { readonly kind: 'idle' }
  // Tipp-Pause läuft oder die Anfrage ist unterwegs.
  | { readonly kind: 'pending' }
  | {
      readonly kind: 'ready';
      readonly query: string;
      readonly suggestions: readonly MenuItemSuggestion[];
    }
  | { readonly kind: 'failed'; readonly failure: LoadFailureKind }
  // Der Server lehnt den Begriff ab (etwa ein Zeichen, das nicht geht): erneut suchen hilft nicht.
  | { readonly kind: 'invalid' }
  | { readonly kind: 'rate_limited' }
  // Sitzung abgelaufen: die Anmeldung übernimmt.
  | { readonly kind: 'expired' };

type Answer = Extract<
  MenuSearchState,
  { readonly kind: 'ready' | 'failed' | 'invalid' | 'expired' }
>;

interface Answered {
  readonly term: string;
  readonly answer: Answer;
}

export interface MenuSearch {
  readonly state: MenuSearchState;
  // Denselben Begriff sofort neu suchen (nach einem Fehler).
  readonly retry: () => void;
}

const DEFAULT_SEARCH_DELAY_MS = 300;

export function useMenuSearch(
  api: NewOrderApi,
  query: string,
  onSessionExpired: () => void,
  delayMs: number = DEFAULT_SEARCH_DELAY_MS,
): MenuSearch {
  const term = query.trim();
  const [answered, setAnswered] = useState<Answered | null>(null);
  const answeredRef = useRef<Answered | null>(null);
  const keepAnswer = useCallback((next: Answered | null) => {
    answeredRef.current = next;
    setAnswered(next);
  }, []);

  const onExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);

  const [limited, setLimited] = useState(false);
  const limitedRef = useRef(false);
  const limitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [runTick, setRunTick] = useState(0);
  const sendNowRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (limitTimerRef.current !== null) clearTimeout(limitTimerRef.current);
    };
  }, []);

  const startLimit = useCallback((seconds: number) => {
    if (!mountedRef.current) return;
    limitedRef.current = true;
    setLimited(true);
    if (limitTimerRef.current !== null) clearTimeout(limitTimerRef.current);
    limitTimerRef.current = setTimeout(() => {
      limitedRef.current = false;
      limitTimerRef.current = null;
      sendNowRef.current = true;
      setLimited(false);
      setRunTick((tick) => tick + 1);
    }, seconds * 1000);
  }, []);

  useEffect(() => {
    const now = sendNowRef.current;
    sendNowRef.current = false;
    if (term === '' || limitedRef.current) return;
    if (answeredRef.current?.term === term) return;
    let current = true;
    const send = () => {
      if (limitedRef.current) return;
      void (async () => {
        let answer: Answer;
        try {
          const result = await api.searchMenu(term);
          if (result.status === 'rate_limited') {
            startLimit(result.retryAfterSeconds);
            return;
          }
          if (!current) return;
          if (result.status === 'ok') {
            answer = { kind: 'ready', query: term, suggestions: result.suggestions };
          } else if (result.status === 'session_expired') {
            onExpiredRef.current();
            answer = { kind: 'expired' };
          } else if (result.status === 'bad_request') {
            answer = { kind: 'invalid' };
          } else {
            answer = { kind: 'failed', failure: toLoadFailure(result.status) };
          }
        } catch {
          // Die API wirft vertragsgemäß nicht; tut sie es doch, gibt es keine Treffer.
          if (!current) return;
          answer = { kind: 'failed', failure: 'error' };
        }
        keepAnswer({ term, answer });
      })();
    };
    if (now) {
      send();
      return () => {
        current = false;
      };
    }
    const timer = setTimeout(send, delayMs);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [api, term, delayMs, runTick, startLimit, keepAnswer]);

  const retry = useCallback(() => {
    if (limitedRef.current) return;
    keepAnswer(null);
    sendNowRef.current = true;
    setRunTick((tick) => tick + 1);
  }, [keepAnswer]);

  return { state: stateOf(term, answered, limited), retry };
}

function stateOf(term: string, answered: Answered | null, limited: boolean): MenuSearchState {
  if (term === '') return { kind: 'idle' };
  const own = answered !== null && answered.term === term ? answered.answer : null;
  if (own?.kind === 'ready') return own;
  if (limited) return { kind: 'rate_limited' };
  return own ?? { kind: 'pending' };
}
