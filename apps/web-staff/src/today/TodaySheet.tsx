import { useCallback, useEffect, useId, useReducer, useRef, type RefObject } from 'react';
import type { TodaySheetApi } from '../api/orders';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { keepFocusInside } from '../focus-trap';
import { DetailBreakdown, DetailStatus, SheetError } from '../orders/detail-content';
import { failureTitle } from '../orders/OverviewNotes';
import { HistoryList } from './HistoryList';
import { toLoadFailure } from './load-failure';
import {
  ENDED_HINT,
  detailReducer,
  historyReducer,
  isOpen,
  type DetailState,
  type HistoryState,
} from './sheet-state';

// Detailblatt der Seite „Heute“ (Prototyp annahme-heute, `sheetHtml`): modal, Überschrift „Bestellung
// <Nr>“, darunter Stand, Verlauf, Positionen, Summe, Kunde. Fokus beim Öffnen auf die Überschrift, Tab kreist im Blatt, Escape, Schleier und „Schließen“ schließen. Nur
// Lesen: eine offene Bestellung wird in der Übersicht bearbeitet, eine beendete bekommt einen Hinweis
// ohne Aktion (für jede Rolle gleich). Detail und Verlauf werden getrennt geladen; scheitert nur der
// Verlauf, bleibt das Detail stehen und der Verlauf hat einen eigenen Hinweis mit „Erneut versuchen“.
// Scheitert das Detail oder fehlt die Bestellung, entfällt der Verlauf. Bei Ausfall hilft ein neuer Versuch
// nicht: statt des Knopfs sagt der Text, wann es wieder geht; nach der Rückkehr ist der Knopf wieder da, das
// Blatt lädt nicht von selbst. Eine abgelaufene Sitzung geht genau einmal nach oben; nach dem Abbau zählt
// keine Antwort mehr.

const HISTORY_OUTAGE_HINT: Readonly<Record<'offline' | 'degraded', string>> = {
  offline: 'Sobald wieder Internet da ist, erneut versuchen.',
  degraded: 'Sobald der Server wieder antwortet, erneut versuchen.',
};

export interface TodaySheetProps {
  readonly api: TodaySheetApi;
  readonly orderId: string;
  // Aus der Zeile bekannt; beim Öffnen über die Adresse erst mit dem Detail.
  readonly orderNumber: string | null;
  readonly timezone: string;
  readonly onClose: () => void;
  readonly onSessionExpired: () => void;
  readonly onEditInOverview: (orderId: string) => void;
  // Verbindungszustand der App; ohne Angabe online.
  readonly connection?: ConnectionStatus;
}

export function TodaySheet({
  api,
  orderId,
  orderNumber,
  timezone,
  onClose,
  onSessionExpired,
  onEditInOverview,
  connection = 'online',
}: TodaySheetProps) {
  const [detail, dispatchDetail] = useReducer(detailReducer, { kind: 'loading' });
  const [history, dispatchHistory] = useReducer(historyReducer, { kind: 'loading' });
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const historyHeadingRef = useRef<HTMLHeadingElement>(null);
  // Abbau oder neuer Abruf: ältere Antworten zählen nicht mehr.
  const detailRequestRef = useRef(0);
  const historyRequestRef = useRef(0);
  const mountedRef = useRef(true);
  // Detail und Verlauf können dieselbe abgelaufene Sitzung melden; nach oben geht sie nur einmal.
  const expiredRef = useRef(false);
  const onExpiredRef = useRef(onSessionExpired);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
    onCloseRef.current = onClose;
  }, [onSessionExpired, onClose]);
  const reportExpired = useCallback(() => {
    if (expiredRef.current) return;
    expiredRef.current = true;
    onExpiredRef.current();
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadDetail = useCallback(async () => {
    detailRequestRef.current += 1;
    const request = detailRequestRef.current;
    const current = () => mountedRef.current && request === detailRequestRef.current;
    try {
      const result = await api.getOrderDetail(orderId);
      if (!current()) return;
      if (result.status === 'ok') dispatchDetail({ type: 'loaded', order: result.order });
      else if (result.status === 'not_found') dispatchDetail({ type: 'not_found' });
      else if (result.status === 'session_expired') reportExpired();
      else dispatchDetail({ type: 'failed', failure: toLoadFailure(result.status) });
    } catch {
      // Die API wirft vertragsgemäß nicht; tut sie es doch, bleibt das Blatt nicht im Laden hängen.
      if (current()) dispatchDetail({ type: 'failed', failure: 'error' });
    }
  }, [api, orderId, reportExpired]);

  const loadHistory = useCallback(async () => {
    historyRequestRef.current += 1;
    const request = historyRequestRef.current;
    const current = () => mountedRef.current && request === historyRequestRef.current;
    try {
      const result = await api.getOrderHistory(orderId);
      if (!current()) return;
      if (result.status === 'ok') dispatchHistory({ type: 'loaded', history: result.history });
      else if (result.status === 'not_found') {
        dispatchHistory({ type: 'failed', failure: 'not_found' });
      } else if (result.status === 'session_expired') reportExpired();
      else dispatchHistory({ type: 'failed', failure: toLoadFailure(result.status) });
    } catch {
      if (current()) dispatchHistory({ type: 'failed', failure: 'error' });
    }
  }, [api, orderId, reportExpired]);

  useEffect(() => {
    void loadDetail();
    void loadHistory();
  }, [loadDetail, loadHistory]);

  // Fokus beim Öffnen auf die Überschrift des Blatts.
  useEffect(() => {
    headingRef.current?.focus();
  }, [orderId]);

  // Escape schließt das Blatt, egal welches Element darin den Fokus hat.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const retryDetail = () => {
    // Der Knopf verschwindet mit dem Laden; der Fokus bleibt im Blatt, auf seiner Überschrift.
    headingRef.current?.focus();
    dispatchDetail({ type: 'retry' });
    void loadDetail();
  };
  const retryHistory = () => {
    // Wie oben: der Fokus bleibt im Blatt, auf der Überschrift des Verlaufs.
    historyHeadingRef.current?.focus();
    dispatchHistory({ type: 'retry' });
    void loadHistory();
  };

  const number = detail.kind === 'ready' ? detail.order.order_number : orderNumber;
  const hint = detail.kind === 'ready' ? ENDED_HINT[detail.order.status] : null;

  return (
    <>
      {/* Tipp neben das Blatt schließt es (Prototyp); Tastatur und Vorleser haben Escape und
          „Schließen“, deshalb bleibt der Schleier aus dem Fokus und dem Zugänglichkeitsbaum. */}
      <div
        className="scrim"
        aria-hidden="true"
        onClick={(event) => {
          // Der zweite Tipp eines Doppeltipps auf die Zeile landet schon auf dem Schleier; er schließt
          // das eben geöffnete Blatt nicht wieder.
          if (event.detail > 1) return;
          onCloseRef.current();
        }}
      />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- nur der Fokus-Einschluss des modalen Dialogs (Tab), keine eigene Bedienung */}
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={keepFocusInside}
      >
        <div className="sheet__head">
          <h2 id={titleId} ref={headingRef} tabIndex={-1}>
            {number === null ? 'Bestellung' : `Bestellung ${number}`}
          </h2>
          <button type="button" className="btn sheet__close" onClick={onClose}>
            Schließen
          </button>
        </div>
        <DetailHead
          state={detail}
          timezone={timezone}
          onRetry={retryDetail}
          connection={connection}
        />
        {/* Status-Region von Anfang an im Baum (leer); manche Vorleser sagen eine erst mit dem Text
            eingefügte Region nicht an. */}
        <div role="status">
          {detail.kind === 'not_found' ? (
            <p className="sheet__hint">
              Diese Bestellung ist nicht mehr vorhanden. Bitte das Blatt schließen und neu laden.
            </p>
          ) : null}
        </div>
        {detail.kind === 'ready' || detail.kind === 'loading' ? (
          <HistorySection
            state={history}
            timezone={timezone}
            headingRef={historyHeadingRef}
            onRetry={retryHistory}
            connection={connection}
          />
        ) : null}
        {detail.kind === 'ready' ? <DetailBreakdown order={detail.order} /> : null}
        {detail.kind === 'ready' ? (
          <div className="sheet__actions">
            {isOpen(detail.order.status) ? (
              <button
                type="button"
                className="btn btn--primary btn--big"
                onClick={() => onEditInOverview(orderId)}
              >
                In der Übersicht bearbeiten
              </button>
            ) : null}
            {hint !== null ? <p className="sheet__hint">{hint}</p> : null}
          </div>
        ) : null}
      </div>
    </>
  );
}

// Was über dem Verlauf steht: Stand, Ladehinweis oder Fehlerfläche. Der Verlauf bleibt dabei an seinem
// Platz im Baum, sein Fokus überlebt das Eintreffen des Details.
function DetailHead({
  state,
  timezone,
  onRetry,
  connection,
}: {
  readonly state: DetailState;
  readonly timezone: string;
  readonly onRetry: () => void;
  readonly connection: ConnectionStatus;
}) {
  if (state.kind === 'loading') return <p className="sheet__hint">Bestellung wird geladen…</p>;
  // „Nicht mehr vorhanden“ steht in der Status-Region des Blatts (siehe dort).
  if (state.kind === 'not_found') return null;
  if (state.kind === 'failed') {
    return <SheetError failure={state.failure} onRetry={onRetry} connection={connection} />;
  }
  return <DetailStatus order={state.order} timezone={timezone} />;
}

function HistorySection({
  state,
  timezone,
  headingRef,
  onRetry,
  connection,
}: {
  readonly state: HistoryState;
  readonly timezone: string;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly onRetry: () => void;
  readonly connection: ConnectionStatus;
}) {
  const titleId = useId();
  const outage = connection === 'offline' || connection === 'degraded' ? connection : null;
  // Verschwindet der Knopf mit dem Fokus, bleibt der Fokus im Blatt; ein Fokus anderswo bleibt, wo er ist.
  useEffect(() => {
    if (outage !== null && document.activeElement === document.body) headingRef.current?.focus();
  }, [outage, headingRef]);
  return (
    <section className="sheet__history" aria-labelledby={titleId}>
      <h3 id={titleId} ref={headingRef} tabIndex={-1} className="form__title">
        Verlauf
      </h3>
      {state.kind === 'loading' ? <p className="sheet__hint">Verlauf wird geladen…</p> : null}
      {/* Nur der Fehler wird angesagt, nicht das Laden; die Region steht von Anfang an (leer) im Baum. */}
      <div role="status" className="sheet__state">
        {state.kind === 'failed' ? (
          <p>
            <b>Verlauf ließ sich nicht laden.</b>{' '}
            {state.failure === 'not_found'
              ? 'Bestellung nicht gefunden.'
              : `${failureTitle(state.failure)}.`}
            {outage !== null ? ` ${HISTORY_OUTAGE_HINT[outage]}` : null}
          </p>
        ) : null}
      </div>
      {state.kind === 'failed' && outage === null ? (
        <div className="empty__acts">
          <button type="button" className="btn" onClick={onRetry}>
            Erneut versuchen
          </button>
        </div>
      ) : null}
      {state.kind === 'ready' ? <HistoryList history={state.history} timezone={timezone} /> : null}
    </section>
  );
}
