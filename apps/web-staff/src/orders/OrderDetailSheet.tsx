import { useCallback, useEffect, useId, useReducer, useRef } from 'react';
import type { OrderDetail, OrderDetailAddress } from '@fluvo/schemas';
import type { OrdersApi } from '../api/orders';
import { ADVANCE_ACTION, UNPAID_ACTION_LABEL, type EndKind, type OrderTarget } from './end-actions';
import { CHANNEL_LABEL, ORDER_TYPE_LABEL, formatCents, formatClock } from './format';
import { REASON_LABEL } from './reason-labels';
import { STATUS_LABEL } from './status-labels';

// Detail-Blatt einer Bestellung (Prototyp annahme-uebersicht, Baustein Sheet): modal, mit Überschrift
// „Bestellung <Nr>", Escape und „Schließen". Lädt das Detail selbst; jeder Fehlerweg hat eine Fläche
// mit Überschrift und „Erneut versuchen", eine abgelaufene Sitzung geht nach oben. Alle Beträge kommen
// vom Server und werden nur formatiert. Bei einer offenen Bestellung zeigt das Blatt den Stand als
// Wellen-Stufen, die Haupt-Aktion (beenden) und die Nebenaktionen mit Grund; die Rückfrage und das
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
}: OrderDetailSheetProps) {
  const [state, dispatch] = useReducer(reducer, { kind: 'loading' });
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const onExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);
  // Nur das Ergebnis des jüngsten Abrufs zählt (Wechsel der Bestellung, Abbau des Blatts).
  const requestRef = useRef(0);

  const fetchDetail = useCallback(async () => {
    requestRef.current += 1;
    const request = requestRef.current;
    try {
      const result = await api.getOrderDetail(orderId);
      if (request !== requestRef.current) return;
      if (result.status === 'ok') dispatch({ type: 'loaded', order: result.order });
      else if (result.status === 'not_found') dispatch({ type: 'not_found' });
      else if (result.status === 'session_expired') onExpiredRef.current();
      else if (result.status === 'network' || result.status === 'timeout')
        dispatch({ type: 'failed', failure: result.status });
      else dispatch({ type: 'failed', failure: 'error' });
    } catch {
      // Die API wirft vertragsgemäß nicht; tut sie es doch, bleibt das Blatt nicht im Laden hängen.
      if (request === requestRef.current) dispatch({ type: 'failed', failure: 'error' });
    }
  }, [api, orderId]);

  useEffect(() => {
    void fetchDetail();
    return () => {
      requestRef.current += 1;
    };
  }, [fetchDetail]);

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
        <SheetBody
          state={state}
          timezone={timezone}
          onRetry={retry}
          onAdvance={onAdvance}
          onEnd={onEnd}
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
}: {
  readonly state: SheetState;
  readonly timezone: string;
  readonly onRetry: () => void;
  readonly onAdvance: SheetAdvanceHandler;
  readonly onEnd: SheetEndHandler;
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
        <SheetActions order={state.order} onAdvance={onAdvance} onEnd={onEnd} />
      ) : null}
    </>
  );
}

// Wellen-Stufen wie im Prototyp (`stages()`), aber ohne Restzeit und ohne Druck-Behauptung: der
// Bon-Druck ist noch nicht gebaut, deshalb „noch kein Druck" statt „Bon gedruckt".
function Stages({ order, timezone }: { readonly order: OrderDetail; readonly timezone: string }) {
  const needsAck = order.channel === 'voice' && !order.acknowledged;
  const last = order.order_type === 'delivery' ? 'Geliefert' : 'Übergeben';
  return (
    <div className="stages">
      {/* Farben über CSS-Klassen, nicht als SVG-Attribut (strenge CSP, siehe Wortmarke). */}
      <svg viewBox="0 0 300 32" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <path className="stage-wave" d="M50 16 Q100 0 150 16 T250 16" />
        <circle className="stage-node is-done" cx="50" cy="16" r="8" />
        <circle className="stage-node" cx="150" cy="16" r="8" />
        <circle className="stage-node" cx="250" cy="16" r="8" />
      </svg>
      <ol className="stages__list" aria-label="Stand der Bestellung">
        <li>
          <b>Eingegangen</b>
          {formatClock(order.received_at, timezone)} · {CHANNEL_LABEL[order.channel]}
        </li>
        <li>
          <b>{needsAck ? 'Quittieren' : 'Bon'}</b>
          {needsAck ? 'noch offen' : 'noch kein Druck'}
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
}: {
  readonly order: OrderDetail;
  readonly onAdvance: SheetAdvanceHandler;
  readonly onEnd: SheetEndHandler;
}) {
  const payId = useId();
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
      <button
        type="button"
        className="btn btn--primary btn--big"
        aria-haspopup="dialog"
        aria-describedby={atCounter ? payId : undefined}
        onClick={(event) => onAdvance(target, event.currentTarget)}
      >
        {ADVANCE_ACTION[order.order_type].label}
      </button>
      <div className="secondary">
        <button
          type="button"
          className="btn"
          aria-haspopup="dialog"
          onClick={(event) => onEnd('unpaid', target, event.currentTarget)}
        >
          {UNPAID_ACTION_LABEL[order.order_type]}
        </button>
        <button
          type="button"
          className="btn"
          aria-haspopup="dialog"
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
