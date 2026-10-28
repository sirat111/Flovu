import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { OrderPreviewResponse, OrderQuoteDraft } from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';
import type { LoadFailureKind } from '../orders/OverviewNotes';
import { toLoadFailure } from '../today/load-failure';
import { quoteDraftOf, type OrderDraft } from './order-draft';

// Vorschau des Servers zum aktuellen Bestellzettel (ADR 0040). Nach `delayMs` Ruhe geht der Zettel als
// `POST /api/orders/preview` hinaus. Die Fassung ist der Inhalt dessen, was gerechnet wird (Bestellart und
// Positionen), nicht das Entwurfs-Objekt: Kundenangaben und die Sperre beim Anlegen ändern keinen Betrag
// und fragen deshalb nicht neu. Jede Änderung am Zettel zählt als neue Fassung, auch A → B → A; eine
// späte Antwort auf einen älteren Lauf wird verworfen. Bremst der Server (429), geht bis zum Ablauf
// keine Anfrage hinaus; danach fragt die Seite genau einmal für den stehenden Zettel neu, ohne zweite
// Tipp-Pause. Eine gültige Antwort zum aktuellen Zettel bleibt stehen, auch wenn danach eine überholte
// Anfrage gebremst wird. Nach einem Fehler fragt `retry` sofort neu. Beträge zeigt die Seite nur aus
// `ready` — ohne aktuelle Antwort steht kein Euro-Betrag als Summe da (Regel 5).

export type OrderPreviewState =
  // Nichts auf dem Zettel: nichts zu rechnen.
  | { readonly kind: 'empty' }
  // Lieferung: Beträge erst mit dem Ort.
  | { readonly kind: 'needs_place' }
  // Tipp-Pause läuft oder die Anfrage ist unterwegs.
  | { readonly kind: 'pending' }
  | { readonly kind: 'ready'; readonly preview: OrderPreviewResponse }
  | { readonly kind: 'failed'; readonly failure: LoadFailureKind }
  | { readonly kind: 'rate_limited' }
  // Sitzung abgelaufen: die Anmeldung übernimmt.
  | { readonly kind: 'expired' };

type Answer = Extract<OrderPreviewState, { readonly kind: 'ready' | 'failed' | 'expired' }>;

interface Answered {
  // Fassung, zu der gefragt wurde.
  readonly version: Version;
  readonly answer: Answer;
}

// Je Änderung des Zettel-Inhalts ein neues Objekt; gleicher Inhalt → dasselbe Objekt.
interface Version {
  readonly body: OrderQuoteDraft | null;
}

export interface OrderPreview {
  readonly state: OrderPreviewState;
  // Denselben Zettel sofort neu rechnen lassen (nach einem Fehler oder einer Ablehnung beim Anlegen).
  readonly retry: () => void;
}

const DEFAULT_PREVIEW_DELAY_MS = 400;

export function useOrderPreview(
  api: NewOrderApi,
  draft: OrderDraft,
  onSessionExpired: () => void,
  delayMs: number = DEFAULT_PREVIEW_DELAY_MS,
): OrderPreview {
  const version = useQuoteVersion(draft);
  const [answered, setAnswered] = useState<Answered | null>(null);
  // Die Antwort zum aktuellen Entwurf, damit ein neuer Lauf (nach der Bremse) nicht doppelt fragt.
  const answeredRef = useRef<Answered | null>(null);
  const keepAnswer = useCallback((next: Answered | null) => {
    answeredRef.current = next;
    setAnswered(next);
  }, []);

  const onExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);

  // Bremse des Servers: ob gerade gebremst wird (für den Hinweis); die Sperre liest jede Anfrage aus der Ref. Nach Ablauf
  // stößt `runTick` genau einen neuen Lauf an — sofort (`sendNowRef`), gewartet wurde schon.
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

  // Nur in Rückrufen gerufen (nach der Antwort), nie während des Zeichnens.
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
    // „Sofort“ gilt nur für genau diesen Lauf; danach wieder mit Tipp-Pause, auch wenn dieser Lauf
    // nichts fragt (leerer Zettel, Lieferung).
    const now = sendNowRef.current;
    sendNowRef.current = false;
    const { body } = version;
    if (body === null || limitedRef.current) return;
    if (answeredRef.current?.version === version) return;
    // Jeder Lauf gilt nur für seinen Entwurf; der Abbau (Änderung, Seite weg) verwirft ihn.
    let current = true;
    const send = () => {
      if (limitedRef.current) return;
      void (async () => {
        let answer: Answer;
        try {
          const result = await api.previewOrder(body);
          // Die Bremse gilt für das Gerät, nicht für den Entwurf: auch eine überholte Antwort setzt sie.
          if (result.status === 'rate_limited') {
            startLimit(result.retryAfterSeconds);
            return;
          }
          if (!current) return;
          if (result.status === 'ok') {
            answer = { kind: 'ready', preview: result.preview };
          } else if (result.status === 'session_expired') {
            onExpiredRef.current();
            answer = { kind: 'expired' };
          } else {
            answer = { kind: 'failed', failure: toLoadFailure(result.status) };
          }
        } catch {
          // Die API wirft vertragsgemäß nicht; tut sie es doch, gibt es keine Summe.
          if (!current) return;
          answer = { kind: 'failed', failure: 'error' };
        }
        keepAnswer({ version, answer });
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
  }, [api, version, delayMs, runTick, startLimit, keepAnswer]);

  const retry = useCallback(() => {
    if (limitedRef.current) return;
    keepAnswer(null);
    sendNowRef.current = true;
    setRunTick((tick) => tick + 1);
  }, [keepAnswer]);

  return { state: stateOf(draft, version, answered, limited), retry };
}

// Fassung des Zettels: bleibt dasselbe Objekt, solange Bestellart und Positionen gleich bleiben.
function useQuoteVersion(draft: OrderDraft): Version {
  const body = quoteDraftOf(draft);
  const key = body === null ? '' : JSON.stringify(body);
  // `body` gehört zu `key`: gleicher Schlüssel, gleicher Inhalt.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => ({ body }), [key]);
}

function stateOf(
  draft: OrderDraft,
  version: Version,
  answered: Answered | null,
  limited: boolean,
): OrderPreviewState {
  if (version.body === null) {
    return draft.lines.length === 0 ? { kind: 'empty' } : { kind: 'needs_place' };
  }
  const own = answered !== null && answered.version === version ? answered.answer : null;
  // Eine gültige Antwort zum aktuellen Zettel verdeckt keine Bremse einer überholten Anfrage.
  if (own?.kind === 'ready') return own;
  if (limited) return { kind: 'rate_limited' };
  return own ?? { kind: 'pending' };
}
