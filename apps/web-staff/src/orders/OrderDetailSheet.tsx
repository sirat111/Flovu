import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useReducer,
  useRef,
} from 'react';
import { OPEN_STATES, type OrderDetail, type PrintingStatusResponse } from '@fluvo/schemas';
import type { OrdersApi } from '../api/orders';
import type { OrderPrintCopiesApi } from '../api/printing';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { keepFocusInside } from '../focus-trap';
import { SheetPrintSaidRegion } from '../printing/print-said';
import { BlockedLine, LockedHere, useBlockedReasonId, useWriteLock } from '../operator/write-lock';
import { BlockedSaidRegion } from './BlockedSaidRegion';
import {
  ADVANCE_ACTION,
  COMMAND_FAILURE_TEXT,
  UNPAID_ACTION_LABEL,
  UNLOCKED,
  sheetPopupOf,
  type AddressSheetDetail,
  type BlockedSaid,
  type CommandFailure,
  type CommandLock,
  type EndKind,
  type EndSheetDetail,
  type OrderTarget,
} from './end-actions';
import { DetailContent, SheetError, type FailureKind } from './detail-content';
import { CHANNEL_LABEL, formatCents, formatClock, formatDue } from './format';
import { needsAcknowledgement } from './needs-ack';
import { CopyStateNote } from '../today/CopyStateNote';
import { SheetLiveNote } from '../live/SheetLiveNote';
import { useSheetPrintStage, type SheetPrintStage } from './print-stage';
import { useSheetEscape } from './use-sheet-escape';
import { SheetHeadRow } from '../SheetHead';

// Detail-Blatt einer Bestellung (Prototyp annahme-uebersicht, Baustein Sheet): modal, mit Überschrift
// „Bestellung <Nr>", Escape und „Schließen". Lädt das Detail selbst; jeder Fehlerweg hat eine Fläche
// mit Überschrift und „Erneut versuchen", eine abgelaufene Sitzung geht nach oben. Alle Beträge kommen
// vom Server und werden nur formatiert. Bei einer offenen Bestellung zeigt das Blatt den Stand als
// Wellen-Stufen, die Haupt-Aktion (erst quittieren, dann beenden) und die Nebenaktionen mit Grund —
// die bleiben auch vor dem Quittieren erreichbar, weil der Server ein Ende nicht davon abhängig
// macht. Quittieren ist ein Tipp ohne Rückfrage (ADR 0010); die Rückfrage und das
// Grund-Blatt legt die Übersicht als eigene Ebene darüber. Liegt eine Ebene darüber, ist das Blatt
// inert und Escape gehört der oberen Ebene.

type SheetState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'failed'; readonly failure: FailureKind }
  | { readonly kind: 'ready'; readonly order: OrderDetail };

type SheetAction =
  | { readonly type: 'loading' }
  | { readonly type: 'not_found' }
  | { readonly type: 'failed'; readonly failure: FailureKind }
  | { readonly type: 'loaded'; readonly order: OrderDetail };

function reducer(_state: SheetState, action: SheetAction): SheetState {
  switch (action.type) {
    case 'loading':
      return { kind: 'loading' };
    case 'not_found':
      return { kind: 'not_found' };
    case 'failed':
      return { kind: 'failed', failure: action.failure };
    case 'loaded':
      return { kind: 'ready', order: action.order };
  }
}

// top: oberste Ebene; covered: Rückfrage liegt darüber; hidden: das Grund-Blatt ersetzt es.
export type SheetLayer = 'top' | 'covered' | 'hidden';

export type SheetAdvanceHandler = (target: OrderTarget, trigger: HTMLElement) => void;
export type SheetEndHandler = (
  kind: EndKind,
  target: OrderTarget,
  trigger: HTMLElement,
  detail: EndSheetDetail,
) => void;
export type SheetAcknowledgeHandler = (id: string, orderNumber: string) => void;
export type SheetAddressHandler = (
  target: OrderTarget,
  trigger: HTMLElement,
  detail: AddressSheetDetail,
) => void;
export type SheetTimeHandler = (target: OrderTarget, trigger: HTMLElement) => void;
export type SheetDetailHandler = (
  target: OrderTarget,
  trigger: HTMLElement,
  detail: OrderDetail,
) => void;

export interface OrderDetailSheetProps {
  readonly api: OrdersApi;
  readonly orderId: string;
  // Aus der Liste bekannt; beim Öffnen über die Adresse erst mit dem Detail.
  readonly orderNumber: string | null;
  readonly timezone: string;
  readonly onClose: () => void;
  readonly onSessionExpired: () => void;
  readonly layer: SheetLayer;
  readonly onAdvance: SheetAdvanceHandler;
  readonly onEnd: SheetEndHandler;
  readonly onAcknowledge: SheetAcknowledgeHandler;
  readonly onAddress: SheetAddressHandler;
  // Ohne sie stehen „Ändern“ und „Notiz ändern“ nicht da.
  readonly onAmend?: SheetDetailHandler | undefined;
  readonly onNote?: SheetDetailHandler | undefined;
  // Zeit umstellen; nur am heutigen Geschäftstag angeboten (`businessDay`), der Server entscheidet.
  readonly onTime?: SheetTimeHandler | undefined;
  readonly businessDay?: string;
  // Ist Quittieren aus diesem Blatt gescheitert, steht der Grund hier statt verdeckt hinter dem Blatt.
  readonly acknowledgeFailure: CommandFailure | null;
  // Hinweis zu einer anderen Bestellung, der sonst im inerten Hintergrund verschwaende.
  readonly notice?: ReactNode;
  // Jede Aenderung laedt das Detail neu: nach einem unklaren Ausgang zeigt das Blatt so den echten
  // Stand. Zeigt es schon eine Bestellung, bleibt sie dabei stehen; sonst ist es ein normaler Abruf.
  readonly reloadKey?: number;
  // Meldet, ob das Blatt einen Fehler beim Quittieren dieser Bestellung gerade selbst zeigen kann.
  readonly onAcknowledgeSlotChange?: (canShow: boolean) => void;
  // Ohne Angabe laeuft kein Befehl.
  readonly lock?: CommandLock;
  // Verbindungszustand der App; ohne Angabe online.
  readonly connection?: ConnectionStatus;
  // Was die Ansage-Region des Blatts gerade zum Sperr-Grund sagt.
  readonly blockedSaid?: BlockedSaid | null;
  // Zustand je Bon-Exemplar für die Wellen-Stufen; ohne sie behauptet die Stufe nichts zum Druck.
  readonly printingApi?: OrderPrintCopiesApi | undefined;
  // Druckzustand der Seite: ein neuer Stand lädt die Exemplare neu.
  readonly printStatus?: PrintingStatusResponse | null | undefined;
  // Jedes geladene Detail; die Übersicht liest daraus, ob ein Pflicht-Hinweis offen ist (ADR 0022 Punkt 9).
  readonly onLoaded?: ((order: OrderDetail) => void) | undefined;
  // Das Detail fand die Bestellung nicht mehr; ein offener Pflicht-Hinweis dazu gilt nicht mehr.
  readonly onNotFound?: ((orderId: string) => void) | undefined;
}

// Der jüngste Stand für die Rückrufe des Blatts. Jeden geladenen Stand erfährt die Übersicht einmal — auch einen ohne
// Pflicht-Hinweis, damit ein erledigter nicht stehen bleibt.
function useLatestState(
  state: SheetState,
  onLoaded: ((order: OrderDetail) => void) | undefined,
  onNotFound: ((orderId: string) => void) | undefined,
  orderId: string,
): RefObject<SheetState> {
  const stateRef = useRef(state);
  const onLoadedRef = useRef(onLoaded);
  const onNotFoundRef = useRef(onNotFound);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(() => {
    onLoadedRef.current = onLoaded;
    onNotFoundRef.current = onNotFound;
  }, [onLoaded, onNotFound]);
  const order = state.kind === 'ready' ? state.order : null;
  useEffect(() => {
    if (order !== null) onLoadedRef.current?.(order);
  }, [order]);
  const gone = state.kind === 'not_found';
  useEffect(() => {
    if (gone) onNotFoundRef.current?.(orderId);
  }, [gone, orderId]);
  return stateRef;
}

export function OrderDetailSheet({
  api,
  orderId,
  orderNumber,
  timezone,
  onClose,
  onSessionExpired,
  layer,
  onAdvance,
  onEnd,
  onAcknowledge,
  onAddress,
  onAmend,
  onNote,
  onTime,
  businessDay,
  acknowledgeFailure,
  notice,
  reloadKey = 0,
  onAcknowledgeSlotChange,
  lock = UNLOCKED,
  connection = 'online',
  blockedSaid = null,
  printingApi,
  printStatus = null,
  onLoaded,
  onNotFound,
}: OrderDetailSheetProps) {
  const [state, dispatch] = useReducer(reducer, { kind: 'loading' });
  const stateRef = useLatestState(state, onLoaded, onNotFound, orderId);
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const onExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);
  // Nur das Ergebnis des jüngsten Abrufs zählt (Wechsel der Bestellung, Abbau des Blatts).
  const requestRef = useRef(0);

  // `quiet`: ein Nachladen, das scheitert, laesst das Gezeigte stehen statt einer Fehlerflaeche.
  const fetchDetail = useCallback(
    async (quiet = false) => {
      requestRef.current += 1;
      const request = requestRef.current;
      try {
        const result = await api.getOrderDetail(orderId);
        if (request !== requestRef.current) return;
        if (result.status === 'ok') dispatch({ type: 'loaded', order: result.order });
        else if (quiet && result.status !== 'not_found' && result.status !== 'session_expired')
          return;
        else if (result.status === 'not_found') dispatch({ type: 'not_found' });
        else if (result.status === 'session_expired') onExpiredRef.current();
        else if (result.status === 'network' || result.status === 'timeout')
          dispatch({ type: 'failed', failure: result.status });
        else dispatch({ type: 'failed', failure: 'error' });
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, bleibt das Blatt nicht im Laden hängen.
        if (request === requestRef.current && !quiet)
          dispatch({ type: 'failed', failure: 'error' });
      }
    },
    [api, orderId],
  );

  useEffect(() => {
    void fetchDetail();
    return () => {
      requestRef.current += 1;
    };
  }, [fetchDetail]);

  const loadedKeyRef = useRef(reloadKey);
  useEffect(() => {
    if (loadedKeyRef.current === reloadKey) return;
    loadedKeyRef.current = reloadKey;
    // Still nur, wenn schon etwas steht: ersetzt das Nachladen einen laufenden ersten Abruf oder steht
    // eine Fehlerflaeche, braucht ein Scheitern wieder Fehlerflaeche und „Erneut versuchen".
    void fetchDetail(stateRef.current.kind === 'ready');
  }, [reloadKey, fetchDetail, stateRef]);

  // Spiegelt die Bedingung, unter der SheetActions den Fehler beim Quittieren zeigt.
  const canShowAckFailure =
    state.kind === 'ready' &&
    state.order.status === 'received' &&
    needsAcknowledgement(state.order);
  const onSlotRef = useRef(onAcknowledgeSlotChange);
  useEffect(() => {
    onSlotRef.current = onAcknowledgeSlotChange;
  }, [onAcknowledgeSlotChange]);
  useEffect(() => {
    onSlotRef.current?.(canShowAckFailure);
  }, [canShowAckFailure]);
  useEffect(() => () => onSlotRef.current?.(false), []);

  const retry = () => {
    // Der Knopf verschwindet mit dem Laden; der Fokus bleibt deshalb im Blatt, auf seiner Überschrift.
    headingRef.current?.focus();
    dispatch({ type: 'loading' });
    void fetchDetail();
  };

  // Fokus beim Öffnen auf die Überschrift des Blatts.
  useEffect(() => {
    headingRef.current?.focus();
  }, [orderId]);

  useSheetEscape(onClose, layer === 'top');
  // Den Stand des Bons nur laden, wenn seine Stufe zu sehen ist; verdeckt eine Ebene das Blatt, zählt es als nicht da.
  const shownOrder = layer !== 'hidden' && state.kind === 'ready' ? state.order : null;
  const printStage = useSheetPrintStage(
    printingApi,
    orderId,
    printStatus,
    timezone,
    onSessionExpired,
    shownOrder,
  );

  const number = state.kind === 'ready' ? state.order.order_number : orderNumber;

  return (
    <>
      {/* Tipp neben das Blatt schließt es (Prototyp); Tastatur und Vorleser haben Escape und
          „Schließen“, deshalb bleibt der Schleier aus dem Fokus und der Zugänglichkeitsbaum. */}
      <div
        className="scrim"
        aria-hidden="true"
        hidden={layer === 'hidden'}
        onClick={() => {
          if (layer === 'top') onClose();
        }}
      />
      <aside
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        hidden={layer === 'hidden'}
        inert={layer !== 'top'}
        // Liegt eine Ebene darüber, schließt die ihren Fokus selbst ein.
        onKeyDown={layer === 'top' ? keepFocusInside : undefined}
      >
        <SheetHeadRow>
          <h2 id={titleId} ref={headingRef} tabIndex={-1}>
            {number === null ? 'Bestellung' : `Bestellung ${number}`}
          </h2>
          <button type="button" className="btn sheet__close" data-detail-close onClick={onClose}>
            Schließen
          </button>
        </SheetHeadRow>
        <SheetLiveNote headingRef={headingRef} />
        {notice}
        <SheetBody
          state={state}
          timezone={timezone}
          onRetry={retry}
          onAdvance={onAdvance}
          onEnd={onEnd}
          onAcknowledge={onAcknowledge}
          onAddress={onAddress}
          onAmend={onAmend}
          onNote={onNote}
          onTime={onTime}
          businessDay={businessDay}
          acknowledgeFailure={acknowledgeFailure}
          lock={lock}
          connection={connection}
          printStage={printStage}
        />
        <BlockedSaidRegion said={blockedSaid} />
        <SheetPrintSaidRegion />
      </aside>
    </>
  );
}

function SheetBody({
  state,
  timezone,
  onRetry,
  onAdvance,
  onEnd,
  onAcknowledge,
  onAddress,
  onAmend,
  onNote,
  onTime,
  businessDay,
  acknowledgeFailure,
  lock,
  connection,
  printStage,
}: {
  readonly state: SheetState;
  readonly timezone: string;
  readonly onRetry: () => void;
  readonly onAdvance: SheetAdvanceHandler;
  readonly onEnd: SheetEndHandler;
  readonly onAcknowledge: SheetAcknowledgeHandler;
  readonly onAddress: SheetAddressHandler;
  readonly onAmend: SheetDetailHandler | undefined;
  readonly onNote: SheetDetailHandler | undefined;
  readonly onTime: SheetTimeHandler | undefined;
  readonly businessDay: string | undefined;
  readonly acknowledgeFailure: CommandFailure | null;
  readonly lock: CommandLock;
  readonly connection: ConnectionStatus;
  readonly printStage: SheetPrintStage;
}) {
  if (state.kind === 'loading') return <p role="status">Bestellung wird geladen…</p>;
  if (state.kind === 'not_found') {
    return (
      <p className="sheet__hint">
        Diese Bestellung ist nicht mehr vorhanden. Bitte das Blatt schließen und neu laden.
      </p>
    );
  }
  if (state.kind === 'failed') {
    return <SheetError failure={state.failure} onRetry={onRetry} connection={connection} />;
  }
  return (
    <>
      {state.order.status === 'received' ? (
        <Stages order={state.order} timezone={timezone} printStage={printStage} />
      ) : OPEN_STATES.includes(state.order.status) ? (
        // Weitere offene Zustände (ADR 0015) haben keine Wellen-Stufen; der Stand der Exemplare steht trotzdem da.
        <NotPrintedNotes
          notPrinted={printStage.notPrinted}
          timezone={timezone}
          waitsForAcknowledgement={needsAcknowledgement(state.order)}
        />
      ) : null}
      <DetailContent order={state.order} timezone={timezone} />
      {state.order.status === 'received' ? (
        <SheetActions
          order={state.order}
          onAdvance={onAdvance}
          onEnd={onEnd}
          onAcknowledge={onAcknowledge}
          onAddress={onAddress}
          onAmend={onAmend}
          onNote={onNote}
          onTime={onTime}
          businessDay={businessDay}
          acknowledgeFailure={acknowledgeFailure}
          lock={lock}
        />
      ) : null}
    </>
  );
}

// Wellen-Stufen wie im Prototyp (`stages()`), ohne Restzeit. Nach dem Quittieren nennt die zweite Stufe den Stand des
// Bons aus dem Zustand der Exemplare (`print-stage`); solange er nicht geladen ist, steht nur „Quittiert“ da — nie eine
// Druck-Behauptung, die nicht vom Server kommt. Vor dem Quittieren steht er daneben, wenn der Bon schon von selbst kam
// (FA-06 2a). Ist ein Exemplar nicht gedruckt, steht darunter je Exemplar Ursache und Handgriff.
function Stages({
  order,
  timezone,
  printStage,
}: {
  readonly order: OrderDetail;
  readonly timezone: string;
  readonly printStage: SheetPrintStage;
}) {
  const needsAck = needsAcknowledgement(order);
  const last = order.order_type === 'delivery' ? 'Geliefert' : 'Übergeben';
  return (
    <div className="stages">
      {/* Farben über CSS-Klassen, nicht als SVG-Attribut (strenge CSP, siehe Wortmarke). */}
      <svg viewBox="0 0 300 32" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <path className="stage-wave" d="M50 16 Q100 0 150 16 T250 16" />
        <circle className="stage-node is-done" cx="50" cy="16" r="8" />
        <circle className={needsAck ? 'stage-node' : 'stage-node is-done'} cx="150" cy="16" r="8" />
        <circle className="stage-node" cx="250" cy="16" r="8" />
      </svg>
      <ol className="stages__list" aria-label="Stand der Bestellung">
        <li>
          <b>Eingegangen</b>
          {formatClock(order.received_at, timezone)} · {CHANNEL_LABEL[order.channel]}
        </li>
        <li>
          <b>{needsAck ? 'Quittieren' : 'Quittiert'}</b>
          {needsAck
            ? ['noch offen', printStage.text].filter((part) => part !== null).join(' · ')
            : printStage.text}
        </li>
        <li>
          <b>{last}</b>
          offen
          {order.due_at !== null ? ` · ${formatDue(order.due_at, timezone)}` : null}
        </li>
      </ol>
      <NotPrintedNotes
        notPrinted={printStage.notPrinted}
        timezone={timezone}
        waitsForAcknowledgement={needsAck}
      />
    </div>
  );
}

// Je nicht gedrucktem Exemplar Ursache und Handgriff; nichts, solange alle gedruckt sind oder nichts geladen ist.
function NotPrintedNotes({
  notPrinted,
  timezone,
  waitsForAcknowledgement,
}: {
  readonly notPrinted: SheetPrintStage['notPrinted'];
  readonly timezone: string;
  readonly waitsForAcknowledgement: boolean;
}) {
  if (notPrinted.length === 0) return null;
  return (
    <div className="notes">
      {notPrinted.map(({ copy, reason }) => (
        <CopyStateNote
          key={copy}
          copy={copy}
          state={{ state: 'not_printed', reason }}
          timezone={timezone}
          waitsForAcknowledgement={waitsForAcknowledgement}
          page="orders"
        />
      ))}
    </div>
  );
}

// „Ändern“ steht bei den Knöpfen daneben. Im Betreiber-Zugriff ist es einzeln gesperrt, während die anderen offen sind:
// Dann steht es mit seinem Grund als Paar unter ihnen. Sind sie alle gesperrt, gilt der eine Grund oben.
function AmendButton({
  order,
  target,
  onAmend,
  blockedReason,
  disabled,
  describedBy,
  place,
}: {
  readonly order: OrderDetail;
  readonly target: OrderTarget;
  readonly onAmend: SheetDetailHandler | undefined;
  readonly blockedReason: string | null;
  readonly disabled: true | undefined;
  readonly describedBy: string | undefined;
  readonly place: 'row' | 'below';
}) {
  const whyId = useId();
  const accessLock = useWriteLock();
  const alone = accessLock !== null && blockedReason !== accessLock;
  if (onAmend === undefined || alone !== (place === 'below')) return null;
  const button = (
    <button
      type="button"
      className="btn"
      aria-disabled={alone || disabled}
      aria-describedby={alone ? whyId : describedBy}
      onClick={(event) => onAmend(target, event.currentTarget, order)}
    >
      Ändern
    </button>
  );
  return alone ? (
    <LockedHere why={accessLock} id={whyId}>
      {button}
    </LockedHere>
  ) : (
    button
  );
}

function SheetActions({
  order,
  onAdvance,
  onEnd,
  onAcknowledge,
  onAddress,
  onAmend,
  onNote,
  onTime,
  businessDay,
  acknowledgeFailure,
  lock,
}: {
  readonly order: OrderDetail;
  readonly onAdvance: SheetAdvanceHandler;
  readonly onEnd: SheetEndHandler;
  readonly onAcknowledge: SheetAcknowledgeHandler;
  readonly onAddress: SheetAddressHandler;
  readonly onAmend: SheetDetailHandler | undefined;
  readonly onNote: SheetDetailHandler | undefined;
  readonly onTime: SheetTimeHandler | undefined;
  readonly businessDay: string | undefined;
  readonly acknowledgeFailure: CommandFailure | null;
  readonly lock: CommandLock;
}) {
  const payId = useId();
  const whyId = useId();
  const busy = lock.acknowledgingId === order.id;
  const disabled = lock.locked || undefined;
  // Das Blatt verdeckt die Meldung über der Liste: der Grund einer Sperre steht hier selbst.
  const blockedReason = lock.blockedReason ?? null;
  const why = useBlockedReasonId(blockedReason, whyId);
  const target: OrderTarget = {
    id: order.id,
    orderNumber: order.order_number,
    orderType: order.order_type,
  };
  const amend = {
    order,
    target,
    onAmend,
    blockedReason,
    disabled,
    describedBy: why,
  };
  // Abholung und Mitnehmen bezahlt der Kunde an der Kasse des Restaurants (ADR 0033); die Summe nennt
  // die Annahme ihm. Vorleser hören den Hinweis beim Fokus auf die Haupt-Aktion.
  const atCounter = order.order_type !== 'delivery';
  const mainDescribedBy = [why, atCounter ? payId : undefined].filter(Boolean).join(' ');
  return (
    <div className="sheet__actions">
      <BlockedLine why={blockedReason} id={whyId} />
      {atCounter ? (
        <p className="sheet__pay" id={payId}>
          <span>
            flovu kassiert nicht: {formatCents(order.total_cents)} an der Kasse des Restaurants.
          </span>
        </p>
      ) : null}
      {acknowledgeFailure !== null && needsAcknowledgement(order) ? (
        <p className="blocked" role="alert">
          {COMMAND_FAILURE_TEXT[acknowledgeFailure]}
        </p>
      ) : null}
      {needsAcknowledgement(order) ? (
        <button
          type="button"
          className="btn btn--big btn--attention"
          aria-busy={busy || undefined}
          aria-disabled={disabled}
          aria-describedby={why}
          onClick={() => onAcknowledge(order.id, order.order_number)}
        >
          {busy ? 'Quittieren läuft…' : 'Quittieren'}
        </button>
      ) : (
        <button
          type="button"
          className="btn btn--primary btn--big"
          aria-haspopup={sheetPopupOf(lock)}
          aria-describedby={mainDescribedBy === '' ? undefined : mainDescribedBy}
          aria-disabled={disabled}
          onClick={(event) => onAdvance(target, event.currentTarget)}
        >
          {ADVANCE_ACTION[order.order_type].label}
        </button>
      )}
      <div className="secondary">
        {order.delivery_address_pending ? (
          <button
            type="button"
            className="btn"
            aria-haspopup={sheetPopupOf(lock)}
            aria-disabled={disabled}
            aria-describedby={why}
            onClick={(event) => onAddress(target, event.currentTarget, order)}
          >
            Adresse nachtragen
          </button>
        ) : null}
        {onTime === undefined || order.business_date !== businessDay ? null : (
          <button
            type="button"
            className="btn"
            aria-haspopup={sheetPopupOf(lock)}
            aria-disabled={disabled}
            aria-describedby={why}
            onClick={(event) => onTime(target, event.currentTarget)}
          >
            {order.order_type === 'delivery' ? 'Lieferzeit ändern' : 'Abholzeit ändern'}
          </button>
        )}
        <AmendButton {...amend} place="row" />
        {onNote === undefined ? null : (
          <button
            type="button"
            className="btn"
            aria-haspopup={sheetPopupOf(lock)}
            aria-disabled={disabled}
            aria-describedby={why}
            onClick={(event) => onNote(target, event.currentTarget, order)}
          >
            Notiz ändern
          </button>
        )}
        <button
          type="button"
          className="btn"
          aria-haspopup={sheetPopupOf(lock)}
          aria-disabled={disabled}
          aria-describedby={why}
          onClick={(event) => onEnd('unpaid', target, event.currentTarget, order)}
        >
          {UNPAID_ACTION_LABEL[order.order_type]}
        </button>
        <button
          type="button"
          className="btn"
          aria-haspopup={sheetPopupOf(lock)}
          aria-disabled={disabled}
          aria-describedby={why}
          onClick={(event) => onEnd('cancel', target, event.currentTarget, order)}
        >
          Stornieren
        </button>
      </div>
      <AmendButton {...amend} place="below" />
    </div>
  );
}
