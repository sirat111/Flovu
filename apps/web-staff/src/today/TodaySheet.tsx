import { useCallback, useEffect, useId, useRef, type RefObject } from 'react';
import type { PrintingStatusResponse } from '@fluvo/schemas';
import type { OrderChangedBonApi } from '../api/order-changed-bon';
import type { OrderReprintApi } from '../api/order-reprint';
import type { OrderPrintCopiesApi } from '../api/printing';
import type { TodaySheetApi } from '../api/orders';
import type { Wait } from '../api/repeat-wait';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { keepFocusInside } from '../focus-trap';
import { DetailBreakdown, DetailStatus, SheetError } from '../orders/detail-content';
import { failureTitle } from '../orders/OverviewNotes';
import { HistoryList } from './HistoryList';
import { SheetPrintSaidRegion } from '../printing/print-said';
import { SheetLiveNote } from '../live/SheetLiveNote';
import { PrintSection } from './PrintSection';
import { SHEET_GONE_TEXT, useTodayReprint } from './TodayReprintNotice';
import type { ReprintKeys } from './reprint-keys';
import { ENDED_HINT, isOpen, type DetailState, type HistoryState } from './sheet-state';
import { useGoneFocus } from './use-gone-focus';
import { useSheetLoads } from './use-sheet-loads';
import { SheetReasonScope } from '../operator/write-lock';
import { SheetHeadRow } from '../SheetHead';

// Detailblatt der Seite „Heute“ (Prototyp annahme-heute, `sheetHtml`): modal, Überschrift „Bestellung
// <Nr>“, darunter Stand, Ausdrucken, Verlauf, Positionen, Summe, Kunde. Fokus beim Öffnen auf die Überschrift, Tab kreist im Blatt, Escape, Schleier und „Schließen“ schließen. Bis
// auf den Nachdruck eines Bons (`PrintSection`, nur mit `reprintApi`) nur Lesen: eine offene Bestellung wird in der
// Übersicht bearbeitet, eine beendete bekommt einen Hinweis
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
  // Nachdruck je Bon-Exemplar; ohne sie zeigt das Blatt keinen Abschnitt „Ausdrucken“.
  readonly reprintApi?: OrderReprintApi | undefined;
  // Wartezeit vor einer Wiederholung des Nachdrucks; hereingereicht, damit Tests ohne echte Wartezeit auskommen.
  readonly reprintWait?: Wait | undefined;
  // Behaltene Nachdruck-Schlüssel der Seite: überstehen Schließen und erneutes Öffnen des Blatts.
  readonly reprintKeys?: ReprintKeys | undefined;
  // Zustand je Bon-Exemplar; ohne sie nennt der Abschnitt „Ausdrucken“ keinen Druckstand.
  readonly printingApi?: OrderPrintCopiesApi | undefined;
  // Letzter Druckzustand der Seite; ein neuer `checked_at` lädt die Exemplare neu.
  readonly printStatus?: PrintingStatusResponse | null | undefined;
  // Wahl im Pflicht-Hinweis protokollieren; ohne sie bleibt es bei der Aufforderung im Blatt.
  readonly changedBonApi?: OrderChangedBonApi | undefined;
  // Die Wahl zum Pflicht-Hinweis ist protokolliert oder war schon getroffen.
  readonly onNoticeSettled?: () => void;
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
  reprintApi,
  reprintWait,
  reprintKeys,
  printingApi,
  printStatus,
  changedBonApi,
  onNoticeSettled,
}: TodaySheetProps) {
  const titleId = useId();
  const describeId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const historyHeadingRef = useRef<HTMLHeadingElement>(null);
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
  const loads = useSheetLoads(api, orderId, reportExpired);
  const { detail, history, reloadQuietly, markGone } = loads;
  const reprint = useTodayReprint(
    detail,
    orderId,
    changedBonApi,
    reloadQuietly,
    reportExpired,
    headingRef,
    onNoticeSettled,
  );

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
    loads.retryDetail();
  };
  const retryHistory = () => {
    // Wie oben: der Fokus bleibt im Blatt, auf der Überschrift des Verlaufs.
    historyHeadingRef.current?.focus();
    loads.retryHistory();
  };

  const goneShown = useGoneFocus(detail.kind === 'not_found', headingRef);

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
        // Steht der Pflicht-Hinweis, ist er der eine modale Dialog.
        aria-modal={!reprint.inert}
        aria-labelledby={titleId}
        // Beschreibung des Blatts: beim Öffnen die Ladezeile, danach der Stand. Ein Vorleser liest sie beim Betreten des
        // Blatts, eine geänderte sagt er nicht von selbst an — gewollt, keine Ansage „geladen“. Fehlerfläche und „nicht
        // mehr vorhanden“ melden sich selbst.
        aria-describedby={
          detail.kind === 'loading' || detail.kind === 'ready' ? describeId : undefined
        }
        onKeyDown={keepFocusInside}
      >
        <SheetReasonScope>
          {/* Außerhalb des inerten Teils, von Anfang an: Die Ansage nach der Wahl kommt im selben Zug, in dem der Rest
            wieder erreichbar wird. */}
          {reprint.region}
          {/* Mit offenem Pflicht-Hinweis ist das Blatt unerreichbar; `display: contents` lässt das Raster des Blatts. */}
          <div className="sheet__inner" inert={reprint.inert}>
            <SheetHeadRow>
              <h2 id={titleId} ref={headingRef} tabIndex={-1}>
                {number === null ? 'Bestellung' : `Bestellung ${number}`}
              </h2>
              <button type="button" className="btn sheet__close" onClick={onClose}>
                Schließen
              </button>
            </SheetHeadRow>
            <SheetLiveNote headingRef={headingRef} />
            <DetailHead
              state={detail}
              describeId={describeId}
              timezone={timezone}
              onRetry={retryDetail}
              connection={connection}
            />
            {reprint.warning}
            {/* Nur zur Bestellung dieses Blatts: wechselt sie, baut der Abschnitt ab, und späte Antworten zählen nicht. */}
            {detail.kind === 'ready' && reprintApi !== undefined && detail.order.id === orderId ? (
              <PrintSection
                key={orderId}
                order={detail.order}
                connection={connection}
                api={reprintApi}
                wait={reprintWait}
                keys={reprintKeys}
                timezone={timezone}
                copiesApi={printingApi}
                printStatus={printStatus}
                onSessionExpired={reportExpired}
                // Der Nachdruck fand die Bestellung nicht mehr: wie beim Laden „nicht mehr vorhanden“.
                onGone={markGone}
                // Inzwischen storniert: still neu laden, der Abschnitt mit dem Fokus bleibt stehen und sperrt danach.
                onCancelled={reloadQuietly}
              />
            ) : null}
            <SheetPrintSaidRegion />
            <GoneNote shown={goneShown} saidElsewhere={reprint.saidGone} />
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
        </SheetReasonScope>
      </div>
      {reprint.dialog}
    </>
  );
}

// „Nicht mehr vorhanden“. Die Status-Region steht von Anfang an im Baum (leer); manche Vorleser sagen eine erst mit dem
// Text eingefügte Region nicht an. Hat der Pflicht-Hinweis den Satz schon angesagt, steht er still daneben: ein zweites
// Mal käme sonst hier.
function GoneNote({
  shown,
  saidElsewhere,
}: {
  readonly shown: boolean;
  readonly saidElsewhere: boolean;
}) {
  const line = shown ? <p className="sheet__hint">{SHEET_GONE_TEXT}</p> : null;
  return (
    <>
      <div role="status">{saidElsewhere ? null : line}</div>
      {saidElsewhere ? line : null}
    </>
  );
}

// Was über dem Verlauf steht: Stand, Ladehinweis oder Fehlerfläche. Der Verlauf bleibt dabei an seinem
// Platz im Baum, sein Fokus überlebt das Eintreffen des Details.
function DetailHead({
  state,
  describeId,
  timezone,
  onRetry,
  connection,
}: {
  readonly state: DetailState;
  // Ladezeile und Stand tragen sie; das Blatt beschreibt sich damit.
  readonly describeId: string;
  readonly timezone: string;
  readonly onRetry: () => void;
  readonly connection: ConnectionStatus;
}) {
  if (state.kind === 'loading') {
    return (
      <p className="sheet__hint" id={describeId}>
        Bestellung wird geladen…
      </p>
    );
  }
  // „Nicht mehr vorhanden“ sagt `GoneNote` an.
  if (state.kind === 'not_found') return null;
  if (state.kind === 'failed') {
    return <SheetError failure={state.failure} onRetry={onRetry} connection={connection} />;
  }
  return <DetailStatus order={state.order} timezone={timezone} id={describeId} />;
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
