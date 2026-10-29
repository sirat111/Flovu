import { useCallback, useEffect, useRef, useState } from 'react';
import {
  MAX_STREET_PREFIX_LENGTH,
  MIN_STREET_PREFIX_LENGTH,
  type StreetSuggestion,
} from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';

// Straßenvorschläge am Straßenfeld der Lieferadresse (`POST /api/streets/search`): ab zwei Zeichen (ohne
// Rand-Leerraum) und nach `delayMs` Ruhe geht der zuletzt getippte Anfang hinaus — wie die Artikelsuche
// mit Tipp-Pause und Fassung (die Fassung ist der Anfang selbst). Zusätzlich wird eine laufende Anfrage
// abgebrochen, sobald sich der Anfang ändert oder der Hook aushängt; eine späte Antwort auf einen älteren
// Anfang wird verworfen. Bremst der Server (429; die Frist hält das API-Objekt), geht bis zum Ablauf
// keine Anfrage hinaus (mindestens eine Sekunde); danach fragt der Hook genau einmal für den stehenden
// Anfang. Ein neuer Versuch (`attempt` wächst) fragt einen Anfang mit leerer Antwort oder Fehler erneut
// und steht bis zur neuen Antwort auf `loading`; Vorschläge gelten weiter als beantwortet. Der Anfang
// ist Teil einer Kundenadresse und lebt nur hier im Speicher, nie in Adresse, Konsole oder
// Browser-Speicher.

export type StreetSearchState =
  | { readonly kind: 'idle' }
  // Tipp-Pause läuft oder die Anfrage ist unterwegs.
  | { readonly kind: 'loading' }
  | { readonly kind: 'results'; readonly suggestions: readonly StreetSuggestion[] }
  | { readonly kind: 'empty' }
  | { readonly kind: 'rate_limited' }
  // Netz, Zeitlimit, Serverfehler, abgelehnter Anfang oder abgelaufene Sitzung: das Feld bleibt frei
  // tippbar, nur ohne Vorschläge.
  | { readonly kind: 'error' };

type Answer = Extract<StreetSearchState, { readonly kind: 'results' | 'empty' | 'error' }>;

interface Answered {
  readonly prefix: string;
  readonly answer: Answer;
  readonly attempt: number;
}

export const STREET_SEARCH_DELAY_MS = 300;
// Auch eine Bremse ohne Frist ruht so lange: sonst fragte der Hook sofort wieder und träfe den Server
// erneut.
const MIN_LIMIT_SECONDS = 1;

export function useStreetSearch(
  api: NewOrderApi,
  input: string,
  onSessionExpired: () => void,
  delayMs: number = STREET_SEARCH_DELAY_MS,
  attempt = 0,
): StreetSearchState {
  const trimmed = input.trim();
  // Über der Grenze des Servers würde er den Anfang ablehnen: dann gar nicht fragen.
  const prefix =
    trimmed.length >= MIN_STREET_PREFIX_LENGTH && trimmed.length <= MAX_STREET_PREFIX_LENGTH
      ? trimmed
      : '';
  const [answered, setAnswered] = useState<Answered | null>(null);
  const answeredRef = useRef<Answered | null>(null);
  const keepAnswer = useCallback((next: Answered) => {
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
    limitTimerRef.current = setTimeout(
      () => {
        limitedRef.current = false;
        limitTimerRef.current = null;
        sendNowRef.current = true;
        setLimited(false);
        setRunTick((tick) => tick + 1);
      },
      Math.max(seconds, MIN_LIMIT_SECONDS) * 1000,
    );
  }, []);

  useEffect(() => {
    const now = sendNowRef.current;
    sendNowRef.current = false;
    if (prefix === '' || limitedRef.current) return;
    // Vorschläge gelten als beantwortet, eine leere Antwort nur im selben Versuch; nach einem Fehler
    // fragt derselbe Anfang erneut.
    const known = answeredRef.current;
    if (
      known !== null &&
      known.prefix === prefix &&
      (known.answer.kind === 'results' ||
        (known.answer.kind === 'empty' && known.attempt === attempt))
    ) {
      return;
    }
    const controller = new AbortController();
    let current = true;
    const send = () => {
      if (limitedRef.current) return;
      void (async () => {
        let answer: Answer;
        try {
          const result = await api.searchStreets(prefix, controller.signal);
          if (result.status === 'rate_limited') {
            startLimit(result.retryAfterSeconds);
            return;
          }
          if (!current || result.status === 'aborted') return;
          if (result.status === 'ok') {
            answer =
              result.suggestions.length === 0
                ? { kind: 'empty' }
                : { kind: 'results', suggestions: result.suggestions };
          } else {
            if (result.status === 'session_expired') onExpiredRef.current();
            answer = { kind: 'error' };
          }
        } catch {
          // Die API wirft vertragsgemäß nicht; tut sie es doch, gibt es keine Vorschläge.
          if (!current) return;
          answer = { kind: 'error' };
        }
        keepAnswer({ prefix, answer, attempt });
      })();
    };
    const timer = now ? null : setTimeout(send, delayMs);
    if (now) send();
    return () => {
      current = false;
      if (timer !== null) clearTimeout(timer);
      controller.abort();
    };
  }, [api, prefix, delayMs, attempt, runTick, startLimit, keepAnswer]);

  return stateOf(prefix, answered, limited, attempt);
}

function stateOf(
  prefix: string,
  answered: Answered | null,
  limited: boolean,
  attempt: number,
): StreetSearchState {
  if (prefix === '') return { kind: 'idle' };
  // Eine leere Antwort oder ein Fehler aus einem früheren Versuch gilt nicht mehr: der Neuversuch lädt.
  const own =
    answered !== null &&
    answered.prefix === prefix &&
    (answered.answer.kind === 'results' || answered.attempt === attempt)
      ? answered.answer
      : null;
  if (own !== null && own.kind !== 'error') return own;
  if (limited) return { kind: 'rate_limited' };
  return own ?? { kind: 'loading' };
}
