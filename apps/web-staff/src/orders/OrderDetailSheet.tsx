import { type ReactNode, useCallback, useEffect, useId, useReducer, useRef } from 'react';
import type { OrderDetail, OrderDetailAddress } from '@fluvo/schemas';
import type { OrdersApi } from '../api/orders';
import {
  ADVANCE_ACTION,
  COMMAND_FAILURE_TEXT,
  UNPAID_ACTION_LABEL,
  UNLOCKED,
  type CommandFailure,
  type CommandLock,
  type EndKind,
  type OrderTarget,
} from './end-actions';
import { CHANNEL_LABEL, ORDER_TYPE_LABEL, formatCents, formatClock } from './format';
import { needsAcknowledgement } from './needs-ack';
import { REASON_LABEL } from './reason-labels';
import { STATUS_LABEL } from './status-labels';

// Detail-Blatt einer Bestellung (Prototyp annahme-uebersicht, Baustein Sheet): modal, mit Überschrift
// „Bestellung <Nr>", Escape und „Schließen". Lädt das Detail selbst; jeder Fehlerweg hat eine Fläche
// mit Überschrift und „Erneut versuchen", eine abgelaufene Sitzung geht nach oben. Alle Beträge kommen
// vom Server und werden nur formatiert. Bei einer offenen Bestellung zeigt das Blatt den Stand als
// Wellen-Stufen, die Haupt-Aktion (erst quittieren, dann beenden) und die Nebenaktionen mit Grund —
// die bleiben auch vor dem Quittieren erreichbar, weil der Server ein Ende nicht davon abhängig
// macht. Quittieren ist ein Tipp ohne Rückfrage (ADR 0010); die Rückfrage und das
// Grund-Blatt legt die Übersicht als eigene Ebene darüber. Liegt eine Ebene darüber, ist das Blatt
// inert und Escape gehört der oberen Ebene.

type FailureKind = 'network' | 'timeout' | 'error';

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

const FAILURE_TEXT: Record<FailureKind, { readonly title: string; readonly detail: string }> = {
  network: {
    title: 'Keine Verbindung.',
    detail:
      'Die Bestellung ließ sich nicht laden. Sobald wieder Internet da ist, erneut versuchen.',
  },
  timeout: {
    title: 'Das hat zu lange gedauert.',
    detail: 'Die Bestellung ließ sich nicht laden. Bitte erneut versuchen.',
  },
  error: {
    title: 'Etwas ist schiefgelaufen.',
    detail: 'Die Bestellung ließ sich nicht laden. Bitte erneut versuchen.',
  },
};

// top: oberste Ebene; covered: Rückfrage liegt darüber; hidden: das Grund-Blatt ersetzt es.
export type SheetLayer = 'top' | 'covered' | 'hidden';

export type SheetAdvanceHandler = (target: OrderTarget, trigger: HTMLElement) => void;
export type SheetEndHandler = (kind: EndKind, target: OrderTarget, trigger: HTMLElement) => void;
export type SheetAcknowledgeHandler = (id: string, orderNumber: string) => void;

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
  acknowledgeFailure,
  notice,
  reloadKey = 0,
  onAcknowledgeSlotChange,
  lock = UNLOCKED,
}: OrderDetailSheetProps) {
  const [state, dispatch] = useReducer(reducer, { kind: 'loading' });
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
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
  }, [reloadKey, fetchDetail]);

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

  // Escape schließt das Blatt, egal welches Element darin den Fokus hat.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  // Liegt eine Ebene darüber, schließt Escape nur diese, nicht auch das Blatt.
  const layerRef = useRef(layer);
  useEffect(() => {
    layerRef.current = layer;
  }, [layer]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && layerRef.current === 'top') onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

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
          if (layer === 'top') onCloseRef.current();
        }}
      />
      <aside
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        hidden={layer === 'hidden'}
        inert={layer !== 'top'}
      >
        <div className="sheet__head">
          <h2 id={titleId} ref={headingRef} tabIndex={-1}>
            {number === null ? 'Bestellung' : `Bestellung ${number}`}
          </h2>
          <button type="button" className="btn sheet__close" onClick={onClose}>
            Schließen
          </button>
        </div>
        {notice}
        <SheetBody
          state={state}
          timezone={timezone}
          onRetry={retry}
          onAdvance={onAdvance}
          onEnd={onEnd}
          onAcknowledge={onAcknowledge}
          acknowledgeFailure={acknowledgeFailure}
          lock={lock}
        />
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
  acknowledgeFailure,
  lock,
}: {
  readonly state: SheetState;
  readonly timezone: string;
  readonly onRetry: () => void;
  readonly onAdvance: SheetAdvanceHandler;
  readonly onEnd: SheetEndHandler;
  readonly onAcknowledge: SheetAcknowledgeHandler;
  readonly acknowledgeFailure: CommandFailure | null;
  readonly lock: CommandLock;
}) {
  if (state.kind === 'loading') return <p role="status">Bestellung wird geladen…</p>;
  if (state.kind === 'not_found') {
    return (
      <p className="sheet__hint">
        Diese Bestellung ist nicht mehr vorhanden. Bitte das Blatt schließen und neu laden.
      </p>
    );
  }
  if (state.kind === 'failed') return <SheetError failure={state.failure} onRetry={onRetry} />;
  return (
    <>
      {state.order.status === 'received' ? (
        <Stages order={state.order} timezone={timezone} />
      ) : null}
      <DetailContent order={state.order} timezone={timezone} />
      {state.order.status === 'received' ? (
        <SheetActions
          order={state.order}
          onAdvance={onAdvance}
          onEnd={onEnd}
          onAcknowledge={onAcknowledge}
          acknowledgeFailure={acknowledgeFailure}
          lock={lock}
        />
      ) : null}
    </>
  );
}

// Wellen-Stufen wie im Prototyp (`stages()`), aber ohne Restzeit und ohne Druck-Behauptung: der
// Bon-Druck ist noch nicht gebaut, deshalb nach dem Quittieren „Bon noch nicht gedruckt" statt
// „Bon gedruckt".
function Stages({ order, timezone }: { readonly order: OrderDetail; readonly timezone: string }) {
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
          {needsAck ? 'noch offen' : 'Bon noch nicht gedruckt'}
        </li>
        <li>
          <b>{last}</b>
          offen
        </li>
      </ol>
    </div>
  );
}

function SheetActions({
  order,
  onAdvance,
  onEnd,
  onAcknowledge,
  acknowledgeFailure,
  lock,
}: {
  readonly order: OrderDetail;
  readonly onAdvance: SheetAdvanceHandler;
  readonly onEnd: SheetEndHandler;
  readonly onAcknowledge: SheetAcknowledgeHandler;
  readonly acknowledgeFailure: CommandFailure | null;
  readonly lock: CommandLock;
}) {
  const payId = useId();
  const busy = lock.acknowledgingId === order.id;
  const disabled = lock.locked || undefined;
  const target: OrderTarget = {
    id: order.id,
    orderNumber: order.order_number,
    orderType: order.order_type,
  };
  // Abholung und Mitnehmen bezahlt der Kunde an der Kasse des Restaurants (ADR 0033); die Summe nennt
  // die Annahme ihm. Vorleser hören den Hinweis beim Fokus auf die Haupt-Aktion.
  const atCounter = order.order_type !== 'delivery';
  return (
    <div className="sheet__actions">
      {atCounter ? (
        <p className="sheet__pay" id={payId}>
          <span>
            fluvo kassiert nicht: {formatCents(order.total_cents)} an der Kasse des Restaurants.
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
          onClick={() => onAcknowledge(order.id, order.order_number)}
        >
          {busy ? 'Quittieren läuft…' : 'Quittieren'}
        </button>
      ) : (
        <button
          type="button"
          className="btn btn--primary btn--big"
          aria-haspopup="dialog"
          aria-describedby={atCounter ? payId : undefined}
          aria-disabled={disabled}
          onClick={(event) => onAdvance(target, event.currentTarget)}
        >
          {ADVANCE_ACTION[order.order_type].label}
        </button>
      )}
      <div className="secondary">
        <button
          type="button"
          className="btn"
          aria-haspopup="dialog"
          aria-disabled={disabled}
          onClick={(event) => onEnd('unpaid', target, event.currentTarget)}
        >
          {UNPAID_ACTION_LABEL[order.order_type]}
        </button>
        <button
          type="button"
          className="btn"
          aria-haspopup="dialog"
          aria-disabled={disabled}
          onClick={(event) => onEnd('cancel', target, event.currentTarget)}
        >
          Stornieren
        </button>
      </div>
    </div>
  );
}

// Fehlerfläche im Blatt: beim Erscheinen Fokus auf ihre Überschrift, damit sie angesagt wird und der
// Fokus nicht mit dem verschwundenen Knopf auf die Seite fällt.
function SheetError({
  failure,
  onRetry,
}: {
  readonly failure: FailureKind;
  readonly onRetry: () => void;
}) {
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  const text = FAILURE_TEXT[failure];
  return (
    <section className="sheet__state" aria-labelledby={titleId}>
      <h3 id={titleId} ref={headingRef} tabIndex={-1}>
        {text.title}
      </h3>
      <p>{text.detail}</p>
      <div className="empty__acts">
        <button type="button" className="btn btn--primary" onClick={onRetry}>
          Erneut versuchen
        </button>
      </div>
    </section>
  );
}

function formatDetailAddress(address: OrderDetailAddress): string {
  const place =
    address.city_district === null
      ? address.postal_code
      : `${address.postal_code} ${address.city_district}`;
  return `${address.street} ${address.house_number}, ${place}`;
}

function DetailContent({
  order,
  timezone,
}: {
  readonly order: OrderDetail;
  readonly timezone: string;
}) {
  const facts = [
    ORDER_TYPE_LABEL[order.order_type],
    CHANNEL_LABEL[order.channel],
    `Eingang ${formatClock(order.received_at, timezone)}`,
  ];
  if (order.ended_at !== null) facts.push(`Ende ${formatClock(order.ended_at, timezone)}`);
  if (order.reason_code !== null) facts.push(REASON_LABEL[order.reason_code]);
  const customer = order.customer;
  return (
    <>
      <p className="st">
        {STATUS_LABEL[order.status]}
        <small>{facts.join(' · ')}</small>
      </p>
      <ul className="lines" aria-label="Positionen">
        {order.positions.map((position) => (
          <li key={position.position_no}>
            <span>{position.quantity}×</span>
            <span>
              {position.item_number !== null ? `${position.item_number} ` : null}
              {position.item_name}
              {position.variant_name !== null ? `, ${position.variant_name}` : null}
              {position.options.length > 0 ? (
                <small>
                  {position.options
                    .map((option) =>
                      option.surcharge_cents > 0
                        ? `${option.name} (+${formatCents(option.surcharge_cents)})`
                        : option.name,
                    )
                    .join(', ')}
                </small>
              ) : null}
              {position.note !== null ? (
                <small className="itemnote">Notiz: {position.note}</small>
              ) : null}
            </span>
            <span>{formatCents(position.line_total_cents)}</span>
          </li>
        ))}
      </ul>
      <div className="sum">
        <span>Zwischensumme</span>
        <span>{formatCents(order.subtotal_cents)}</span>
        {order.delivery !== null ? (
          <>
            <span>Liefergebühr {order.delivery.zone_name}</span>
            <span>{formatCents(order.delivery.fee_cents)}</span>
          </>
        ) : null}
        <span className="total">Summe</span>
        <span className="total">{formatCents(order.total_cents)}</span>
      </div>
      {customer !== null ? (
        <div className="who">
          <p>{customer.contact_name ?? 'ohne Namen'}</p>
          {customer.contact_phone !== null ? <p>{customer.contact_phone}</p> : null}
          {customer.address !== null ? (
            <p>
              {formatDetailAddress(customer.address)}
              {customer.address.floor !== null ? ` · ${customer.address.floor}` : null}
            </p>
          ) : null}
          {customer.note !== null ? <p className="ordernote">{customer.note}</p> : null}
        </div>
      ) : null}
    </>
  );
}
