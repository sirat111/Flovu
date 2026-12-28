import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { OrderPreviewError, OrderPreviewResponse, OrderQuoteDraft } from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';
import type { LoadFailureKind } from '../orders/OverviewNotes';
import { toLoadFailure } from '../today/load-failure';
import { quoteDraftOf, quoteKeyOf, type OrderDraft } from './order-draft';

// Vorschau des Servers zum aktuellen Bestellzettel (ADR 0040). Nach `delayMs` Ruhe geht der Zettel
// als `POST /api/orders/preview` hinaus. Die Fassung ist der Inhalt dessen, was gerechnet wird
// (Bestellart, Positionen und bei Lieferung PLZ und Ortsteil des Ortes), nicht das Entwurfs-Objekt:
// Kundenangaben, Straße, Hausnummer, Stockwerk und die Sperre beim Anlegen ändern keinen Betrag und
// fragen deshalb nicht neu. Eine Lieferung ohne Ort fragt ohne Adresse: Der Server nennt dann den
// Warenwert und `incomplete` (ADR 0040, Nachtrag 2026-11-03). Zur Fassung gehört auch die Runde
// (`previewRoundOf`, steigt mit jeder sicheren Ablehnung): danach steht schon im ersten Bild keine alte
// Antwort mehr da, der Zwischenspeicher trifft nicht, und die Vorschau fragt neu — gleich in welcher
// Reihenfolge Senden, Umschalten und Antwort kommen. `onRequest` meldet, wenn eine Anfrage wirklich
// hinausgeht (nach der Tipp-Pause), mit ihrem Body. Jede Änderung am Zettel zählt als neue Fassung,
// auch A → B → A; eine späte Antwort auf einen älteren Lauf wird verworfen. Bremst der Server
// (429), geht bis zum Ablauf keine Anfrage hinaus; danach fragt die Seite genau einmal für den
// stehenden Zettel neu, ohne zweite Tipp-Pause. Eine gültige Antwort zum aktuellen Zettel bleibt
// stehen, auch wenn danach eine überholte Anfrage gebremst wird. Nach einem Fehler fragt `retry`
// sofort neu. Beträge zeigt die Seite nur aus `ready`, dann aber alle, die der Server gerechnet hat, und
// ein Grund steht daneben; ohne aktuelle Antwort steht kein Euro-Betrag da (Regel 5). Offline
// (`offline`) geht keine Anfrage hinaus und es steht kein Betrag da, auch nicht der zuletzt berechnete
// (ADR 0013); nach der Rückkehr fragt die Seite genau einmal für den stehenden Zettel neu — auch wenn
// dazu eine Antwort von vor der Störung da ist. Ist der Zettel gesperrt (`held`, beim Ändern vom Speichern an),
// geht ebenfalls nichts hinaus, und eine laufende Anfrage zählt nicht mehr: Der Server hat die Änderung womöglich
// schon und lehnt jede Rechnung zur alten Fassung ab. Eine Antwort, die schon dasteht, bleibt; ist der Zettel wieder
// offen, fragt die Seite nach, wenn eine fehlt.

export type OrderPreviewState =
  // Nichts auf dem Zettel: nichts zu rechnen.
  | { readonly kind: 'empty' }
  // Tipp-Pause läuft oder die Anfrage ist unterwegs.
  | { readonly kind: 'pending' }
  | { readonly kind: 'ready'; readonly preview: OrderPreviewResponse }
  | { readonly kind: 'failed'; readonly failure: LoadFailureKind }
  // Der Server weist den Zettel zurück (400): ein Neuversuch ändert daran nichts.
  | { readonly kind: 'invalid' }
  | { readonly kind: 'rate_limited' }
  // Sitzung abgelaufen: die Anmeldung übernimmt.
  | { readonly kind: 'expired' }
  // Keine Verbindung: keine Anfrage, kein Betrag.
  | { readonly kind: 'offline' }
  // Zettel gesperrt, ohne Antwort dazu: keine Anfrage, kein Betrag.
  | { readonly kind: 'held' };

// Der Code, mit dem `createOrder` jetzt ablehnen würde; `null`, wenn die Antwort keine Ablehnung ist:
// angenommen oder, ohne Ort, noch nicht beurteilbar.
export function previewRejectionOf(preview: OrderPreviewResponse): OrderPreviewError | null {
  const { verdict } = preview;
  return verdict.ok || 'incomplete' in verdict ? null : verdict.error;
}

type Answer = Extract<
  OrderPreviewState,
  { readonly kind: 'ready' | 'failed' | 'invalid' | 'expired' }
>;

interface Answered {
  // Fassung, zu der gefragt wurde.
  readonly version: Version;
  readonly answer: Answer;
}

// Je Änderung des Zettel-Inhalts ein neues Objekt; gleicher Inhalt → dasselbe Objekt. `key`: der Inhalt
// als Text, für den Zwischenspeicher.
interface Version {
  readonly body: OrderQuoteDraft | null;
  readonly key: string;
}

// Letzte angenommene Vorschau je Eingabe (höchstens so viele wie offene Eingaben): schaltet man zurück
// und der Zettel ist unverändert, steht die Summe sofort da, ohne neue Anfrage. Nur die letzte Antwort je
// Eingabe — ändert man den Zettel hin und zurück, fragt die Seite wie bisher neu. Höchstens
// `PREVIEW_MEMO_MAX_AGE_MS` alt nach der hereingereichten Uhr: danach können Karte oder Liefergebühr
// anders sein, und die Seite fragt neu. Lädt die Karte neu, leert die Seite den Speicher (`clear`).
export interface PreviewMemo {
  readonly entries: Map<
    string,
    { readonly key: string; readonly preview: OrderPreviewResponse; readonly at: number }
  >;
  readonly now: () => number;
}

const PREVIEW_MEMO_SIZE = 3;
export const PREVIEW_MEMO_MAX_AGE_MS = 60_000;

export function createPreviewMemo(now: () => number): PreviewMemo {
  return { entries: new Map(), now };
}

function remember(memo: PreviewMemo, draftId: string, key: string, preview: OrderPreviewResponse) {
  const { entries } = memo;
  entries.delete(draftId);
  entries.set(draftId, { key, preview, at: memo.now() });
  for (const oldest of entries.keys()) {
    if (entries.size <= PREVIEW_MEMO_SIZE) break;
    entries.delete(oldest);
  }
}

function recalled(
  memo: PreviewMemo | undefined,
  draftId: string,
  version: Version,
): Answered | null {
  if (memo === undefined || version.body === null) return null;
  const hit = memo.entries.get(draftId);
  if (hit === undefined || hit.key !== version.key) return null;
  if (memo.now() - hit.at > PREVIEW_MEMO_MAX_AGE_MS) {
    memo.entries.delete(draftId);
    return null;
  }
  return { version, answer: { kind: 'ready', preview: hit.preview } };
}

export interface OrderPreview {
  readonly state: OrderPreviewState;
  // Schlüssel der Fassung, zu der `state` gehört (für die Seite: gehört eine Antwort zur Fassung
  // beim Einhängen?).
  readonly versionKey: string;
  // Die stehende Antwort verwerfen und denselben Zettel sofort neu rechnen lassen (nach einem
  // Fehler); während der Bremse erst nach ihrem Ablauf.
  readonly retry: () => void;
}

const DEFAULT_PREVIEW_DELAY_MS = 400;

const OFFLINE: OrderPreviewState = { kind: 'offline' };

export function useOrderPreview(
  api: NewOrderApi,
  draft: OrderDraft,
  onSessionExpired: () => void,
  delayMs: number = DEFAULT_PREVIEW_DELAY_MS,
  memo?: PreviewMemo,
  onRequest?: (body: OrderQuoteDraft) => void,
  offline = false,
  // Was die Antwort außer dem Zettel bestimmt (beim Ändern die übernommenen Positionen): Ändert es sich, gilt die
  // stehende Antwort nicht mehr, und es wird neu gefragt. Der Schlüssel der Fassung (`versionKey`) bleibt der des
  // Zettels, damit eine Kombi-Wahl ihn weiter gegen `quoteKeyOf` prüfen kann.
  contextKey = '',
  held = false,
): OrderPreview {
  const version = useQuoteVersion(draft, contextKey);
  const onRequestRef = useRef(onRequest);
  useEffect(() => {
    onRequestRef.current = onRequest;
  }, [onRequest]);
  const [answered, setAnswered] = useState<Answered | null>(() =>
    recalled(memo, draft.id, version),
  );
  // Die Antwort zum aktuellen Entwurf, damit ein neuer Lauf (nach der Bremse) nicht doppelt fragt.
  const answeredRef = useRef<Answered | null>(answered);
  const draftIdRef = useRef(draft.id);
  const memoRef = useRef(memo);
  const keepAnswer = useCallback((next: Answered | null) => {
    answeredRef.current = next;
    setAnswered(next);
    if (next?.answer.kind === 'ready' && memoRef.current !== undefined) {
      remember(memoRef.current, draftIdRef.current, next.version.key, next.answer.preview);
    }
  }, []);

  // Generation der Antworten: `retry` verwirft alles davor, auch Antworten, die noch unterwegs sind
  // — sonst füllte eine während der Bremse noch laufende Anfrage Anzeige und Zwischenspeicher
  // wieder.
  const generationRef = useRef(0);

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

  // Offline: keine Antwort von vor der Störung gilt nach der Rückkehr (ADR 0013). Sie wird schon beim
  // Wechsel verworfen, auch eine noch laufende und der gemerkte Eintrag: nach der Rückkehr steht sofort
  // `pending` (oder die Bremse) da, und gefragt wird genau einmal — während der Bremse erst nach ihrem
  // Ablauf.
  if (offline && answered !== null) setAnswered(null);
  useEffect(() => {
    if (offline) {
      generationRef.current += 1;
      answeredRef.current = null;
      // Ganzer Speicher: auch gemerkte Antworten anderer Eingaben sind von vor der Störung.
      memoRef.current?.entries.clear();
      return;
    }
    if (held) return;
    // „Sofort“ gilt nur für genau diesen Lauf; danach wieder mit Tipp-Pause, auch wenn dieser Lauf
    // nichts fragt (leerer Zettel).
    const now = sendNowRef.current;
    sendNowRef.current = false;
    const { body } = version;
    if (body === null || limitedRef.current) return;
    if (answeredRef.current?.version === version) return;
    // Jeder Lauf gilt nur für seinen Entwurf; der Abbau (Änderung, Seite weg) verwirft ihn.
    let current = true;
    const send = () => {
      if (limitedRef.current) return;
      const generation = generationRef.current;
      onRequestRef.current?.(body);
      void (async () => {
        let answer: Answer;
        try {
          const result = await api.previewOrder(body);
          // Die Sperrfrist fürs Gerät hält das API-Objekt (über alle Eingaben, auch nach dem Umschalten);
          // hier nur Hinweis und Neuversuch dieser Eingabe — auch eine überholte Antwort setzt sie.
          if (result.status === 'rate_limited') {
            startLimit(result.retryAfterSeconds);
            return;
          }
          if (!current || generation !== generationRef.current) return;
          if (result.status === 'ok') {
            answer = { kind: 'ready', preview: result.preview };
          } else if (result.status === 'bad_request') {
            answer = { kind: 'invalid' };
          } else if (result.status === 'session_expired') {
            onExpiredRef.current();
            answer = { kind: 'expired' };
          } else {
            answer = { kind: 'failed', failure: toLoadFailure(result.status) };
          }
        } catch {
          // Die API wirft vertragsgemäß nicht; tut sie es doch, gibt es keine Summe.
          if (!current || generation !== generationRef.current) return;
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
  }, [api, version, delayMs, runTick, startLimit, keepAnswer, offline, held]);

  // Die stehende Antwort und der gemerkte Eintrag gelten nicht mehr — auch während der Bremse, dann
  // steht der Hinweis auf die Bremse da und gefragt wird nach ihrem Ablauf.
  const retry = useCallback(() => {
    generationRef.current += 1;
    keepAnswer(null);
    memoRef.current?.entries.delete(draftIdRef.current);
    if (limitedRef.current) return;
    sendNowRef.current = true;
    setRunTick((tick) => tick + 1);
  }, [keepAnswer]);

  return {
    state: offline ? OFFLINE : stateOf(version, answered, limited, held),
    versionKey: version.key,
    retry,
  };
}

// Fassung des Zettels: bleibt dasselbe Objekt, solange Bestellart, Positionen, (bei Lieferung)
// PLZ und Ortsteil und die Runde (Sendeversuch, `previewRoundOf`) gleich bleiben.
function useQuoteVersion(draft: OrderDraft, contextKey: string): Version {
  const body = quoteDraftOf(draft);
  // Derselbe Schlüssel, mit dem eine Kombi-Wahl prüft, ob ein Vorschlag noch zum Zettel gehört.
  const key = quoteKeyOf(draft);
  // `body` gehört zu `key`: gleicher Schlüssel, gleicher Inhalt.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => ({ body, key }), [key, contextKey]);
}

function stateOf(
  version: Version,
  answered: Answered | null,
  limited: boolean,
  held: boolean,
): OrderPreviewState {
  if (version.body === null) return { kind: 'empty' };
  const own = answered !== null && answered.version === version ? answered.answer : null;
  // Eine gültige Antwort zum aktuellen Zettel verdeckt keine Bremse einer überholten Anfrage.
  if (own?.kind === 'ready') return own;
  if (held) return { kind: 'held' };
  if (limited) return { kind: 'rate_limited' };
  return own ?? { kind: 'pending' };
}
