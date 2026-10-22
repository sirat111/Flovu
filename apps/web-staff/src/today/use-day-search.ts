import { useCallback, useEffect, useRef, useState } from 'react';
import type { DaySearchApi } from '../api/orders';
import type { LoadFailureKind } from '../orders/OverviewNotes';
import { phoneSuffixOf } from './day-search';
import { toLoadFailure } from './load-failure';

// Suchbegriff der Seite „Heute“ und die Suche nach dem Ende der Rufnummer am Server. Nummer, Name und
// Straße sucht die Ansicht selbst (`searchDay`); nur ein Begriff aus Ziffern geht nach `delayMs` Ruhe als
// POST an den Server. Jede Eingabe ist eine neue Fassung des Begriffs; eine Antwort gilt nur für ihre
// Fassung, eine ausstehende wird mit jeder neuen Eingabe verworfen (auch bei A → B → A). Wird die Liste
// neu geladen (`refreshKey`), fragt eine aktive Ziffernsuche erneut — auch nach einem Fehler —, bis dahin
// bleiben ihre Treffer stehen. Der Begriff ist Personendatum: er bleibt im Speicher dieser Ansicht, nie
// in Adresse, Konsole oder dauerhaftem Speicher (Regel 8).

export type DaySearchStatus =
  | { readonly kind: 'idle' }
  // Entprellen oder Anfrage läuft; `sent`: die Anfrage ist unterwegs (nach dem Entprellen).
  | { readonly kind: 'searching'; readonly sent: boolean }
  | { readonly kind: 'done' }
  // Rufnummer nicht durchsucht; die lokale Suche gilt weiter.
  | { readonly kind: 'offline'; readonly failure: LoadFailureKind }
  // Der Server bremst die Suche (429): bis zum Ablauf keine Anfrage, die lokale Suche gilt weiter.
  | { readonly kind: 'rate_limited'; readonly retryAfterSeconds: number };

type ServerAnswer =
  | {
      readonly kind: 'done';
      readonly ids: ReadonlySet<string>;
      readonly truncated: boolean;
    }
  | { readonly kind: 'offline'; readonly failure: LoadFailureKind }
  // Sitzung abgelaufen: Endzustand, die Anmeldung übernimmt.
  | { readonly kind: 'expired' };

interface Answered {
  readonly version: number;
  readonly refreshKey: number;
  readonly answer: ServerAnswer;
}

export interface DaySearch {
  readonly query: string;
  readonly setQuery: (query: string) => void;
  readonly clear: () => void;
  // IDs, die der Server zum aktuellen Begriff gefunden hat; `null`, solange keine gilt.
  readonly serverIds: ReadonlySet<string> | null;
  // Die Antwort gehört zum aktuellen Listenstand (nach „Neu laden“ erst wieder mit der neuen Antwort).
  readonly serverIdsFresh: boolean;
  readonly status: DaySearchStatus;
  // Der Server hat nur eine gekürzte Tagesseite durchsucht.
  readonly truncated: boolean;
  // Die Anfrage zum aktuellen Begriff wurde eben gebremst (nicht ein späterer Begriff in der Wartezeit).
  readonly limitHitNow: boolean;
}

const DEFAULT_DELAY_MS = 300;

export function useDaySearch(
  searchApi: DaySearchApi | undefined,
  onSessionExpired: () => void,
  // Wechselt mit jedem erfolgreichen Laden der Liste.
  refreshKey: number,
  delayMs: number = DEFAULT_DELAY_MS,
): DaySearch {
  const [query, setQueryState] = useState('');
  // Jede Eingabe ist eine neue Fassung, auch wenn die Ziffernfolge gleich bleibt.
  const [version, setVersion] = useState(0);
  const [answered, setAnswered] = useState<Answered | null>(null);
  // Fassung und Listenstand, für die die Anfrage gerade unterwegs ist.
  const [sent, setSent] = useState<{
    readonly version: number;
    readonly refreshKey: number;
  } | null>(null);
  const onExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);
  // Bremse des Servers (429): Wartezeit für den Hinweis. Die Sperre liest jede Anfrage aus der Ref, auch
  // eine schon entprellte; nach Ablauf fragt `retryTick` genau einmal für den stehenden Begriff erneut —
  // so stimmt „in N Sekunden erneut“, und kein Begriff bleibt still ungesucht.
  const [limited, setLimited] = useState<number | null>(null);
  const limitedRef = useRef(false);
  const limitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  // Die Fassung, deren Anfrage gebremst wurde: nur zu ihr gehört die Ansage der Bremse.
  const [limitedAtVersion, setLimitedAtVersion] = useState<number | null>(null);
  // Nach dem Abbau startet keine Bremse mehr einen Timer.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (limitTimerRef.current !== null) clearTimeout(limitTimerRef.current);
    };
  }, []);
  // Die Antwort zur aktuellen Fassung, für den Neuversuch nach der Bremse (ohne den Effekt bei jeder
  // Antwort neu anzustoßen).
  const answeredRef = useRef<Answered | null>(null);
  const keepAnswer = useCallback((next: Answered) => {
    answeredRef.current = next;
    setAnswered(next);
  }, []);

  const suffix = searchApi === undefined ? null : phoneSuffixOf(query);

  // Nur in Rückrufen gerufen (nach der Antwort), nie während des Zeichnens.
  const startLimit = useCallback((seconds: number) => {
    if (!mountedRef.current) return;
    limitedRef.current = true;
    setLimited(seconds);
    if (limitTimerRef.current !== null) clearTimeout(limitTimerRef.current);
    limitTimerRef.current = setTimeout(() => {
      limitedRef.current = false;
      limitTimerRef.current = null;
      setLimited(null);
      setRetryTick((tick) => tick + 1);
    }, seconds * 1000);
  }, []);

  useEffect(() => {
    if (suffix === null || searchApi === undefined || limitedRef.current) return;
    // Liegt zu dieser Fassung und diesem Listenstand schon eine Antwort vor (etwa nach dem Ablauf einer
    // Bremse, die eine überholte Anfrage traf), wird nicht noch einmal gefragt.
    const known = answeredRef.current;
    if (known !== null && known.version === version && known.refreshKey === refreshKey) return;
    // Jeder Lauf gilt nur für seine Fassung; der Abbau (neue Eingabe, neue Liste, Seite weg) verwirft ihn.
    let current = true;
    const timer = setTimeout(() => {
      // Kam die Bremse erst nach dem Tippen, wartet auch diese Anfrage; den Neuversuch löst der Ablauf aus.
      if (limitedRef.current) return;
      setSent({ version, refreshKey });
      void (async () => {
        let answer: ServerAnswer;
        try {
          const result = await searchApi.searchOrdersByPhoneSuffix(suffix);
          // Die Bremse gilt für das Gerät, nicht für den Begriff: auch eine überholte Antwort setzt sie.
          if (result.status === 'rate_limited') {
            startLimit(result.retryAfterSeconds);
            if (current) setLimitedAtVersion(version);
            return;
          }
          if (!current) return;
          if (result.status === 'ok') {
            answer = {
              kind: 'done',
              ids: new Set(result.result.order_ids),
              truncated: result.result.truncated,
            };
          } else if (result.status === 'session_expired') {
            onExpiredRef.current();
            answer = { kind: 'expired' };
          } else {
            answer = { kind: 'offline', failure: toLoadFailure(result.status) };
          }
        } catch {
          // Die API wirft vertragsgemäß nicht; tut sie es doch, gilt die Rufnummer als nicht durchsucht.
          if (!current) return;
          answer = { kind: 'offline', failure: 'error' };
        }
        keepAnswer({ version, refreshKey, answer });
      })();
    }, delayMs);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [suffix, searchApi, delayMs, version, refreshKey, retryTick, startLimit, keepAnswer]);

  const setQuery = (next: string) => {
    setQueryState(next);
    setVersion((v) => v + 1);
  };
  const clear = () => setQuery('');

  // Nur die Antwort auf die aktuelle Fassung gilt. Ist sie zu einer älteren Liste, bleibt sie stehen,
  // bis die neue Anfrage antwortet; die Suche läuft dann aber wieder.
  const own = suffix !== null && answered?.version === version ? answered : null;
  const fresh = own !== null && own.refreshKey === refreshKey;
  const answer = own?.answer ?? null;
  let status: DaySearchStatus;
  if (suffix === null || answer?.kind === 'expired') status = { kind: 'idle' };
  else if (limited !== null) status = { kind: 'rate_limited', retryAfterSeconds: limited };
  else if (!fresh || answer === null) {
    status = {
      kind: 'searching',
      sent: sent?.version === version && sent.refreshKey === refreshKey,
    };
  } else if (answer.kind === 'done') status = { kind: 'done' };
  else status = { kind: 'offline', failure: answer.failure };

  return {
    query,
    setQuery,
    clear,
    serverIds: answer?.kind === 'done' ? answer.ids : null,
    serverIdsFresh: fresh,
    status,
    truncated: answer?.kind === 'done' && answer.truncated,
    limitHitNow: status.kind === 'rate_limited' && limitedAtVersion === version,
  };
}
