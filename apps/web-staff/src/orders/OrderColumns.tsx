import { useId } from 'react';
import type { OpenOrderListItem } from '@fluvo/schemas';
import { ADVANCE_ACTION, type OrderTarget } from './end-actions';
import {
  CHANNEL_LABEL,
  ORDER_TYPE_LABEL,
  formatCents,
  formatClock,
  formatListAddress,
} from './format';

// Zwei Spalten nach Bestellart (im Piloten gibt es nur einen offenen Zustand, K3): „Lieferungen" und
// „Abholung und Mitnehmen". Jede Marke steht als Wort in der Zeile, Farbe kommt nur dazu. Die
// Reihenfolge der Zeilen ist die des Servers. Jede Zeile öffnet über einen Knopf das Detail-Blatt; der
// Statusknopf rechts beendet sie nach einer Rückfrage (die stellt die Übersicht).

export type OpenOrderHandler = (id: string, orderNumber: string, trigger: HTMLElement) => void;
export type AdvanceHandler = (target: OrderTarget, trigger: HTMLElement) => void;

interface ColumnsProps {
  readonly orders: readonly OpenOrderListItem[];
  readonly timezone: string;
  readonly businessDay: string;
  readonly onOpen: OpenOrderHandler;
  readonly onAdvance: AdvanceHandler;
}

export function OrderColumns({ orders, timezone, businessDay, onOpen, onAdvance }: ColumnsProps) {
  const deliveries = orders.filter((o) => o.order_type === 'delivery');
  const counter = orders.filter((o) => o.order_type !== 'delivery');
  return (
    <div className="lanes">
      <Lane
        title="Lieferungen"
        emptyText="Keine Lieferung offen."
        orders={deliveries}
        timezone={timezone}
        businessDay={businessDay}
        onOpen={onOpen}
        onAdvance={onAdvance}
      />
      <Lane
        title="Abholung und Mitnehmen"
        emptyText="Niemand wartet am Tresen."
        orders={counter}
        timezone={timezone}
        businessDay={businessDay}
        onOpen={onOpen}
        onAdvance={onAdvance}
      />
    </div>
  );
}

function Lane({
  title,
  emptyText,
  orders,
  timezone,
  businessDay,
  onOpen,
  onAdvance,
}: ColumnsProps & { readonly title: string; readonly emptyText: string }) {
  const headingId = useId();
  return (
    <section className="lane" aria-labelledby={headingId}>
      <div className="lane__head">
        <h2 id={headingId}>{title}</h2>
        <span className="lane__count">
          {orders.length}
          <span className="visually-hidden"> Bestellungen</span>
        </span>
      </div>
      {orders.length > 0 ? (
        <ul className="rows">
          {orders.map((order) => (
            <OrderRow
              key={order.id}
              order={order}
              timezone={timezone}
              businessDay={businessDay}
              onOpen={onOpen}
              onAdvance={onAdvance}
            />
          ))}
        </ul>
      ) : (
        <p className="lane__empty">{emptyText}</p>
      )}
    </section>
  );
}

// Knopf über der ganzen Zeile (Baustein .row__open); der Name nennt die Bestellung für Vorleser.
export function RowOpenButton({
  id,
  orderNumber,
  onOpen,
}: {
  readonly id: string;
  readonly orderNumber: string;
  readonly onOpen: OpenOrderHandler;
}) {
  return (
    <button
      type="button"
      className="row__open"
      aria-haspopup="dialog"
      onClick={(event) => onOpen(id, orderNumber, event.currentTarget)}
    >
      <span className="visually-hidden">Bestellung {orderNumber} öffnen</span>
    </button>
  );
}

function OrderRow({
  order,
  timezone,
  businessDay,
  onOpen,
  onAdvance,
}: {
  readonly order: OpenOrderListItem;
  readonly timezone: string;
  readonly businessDay: string;
  readonly onOpen: OpenOrderHandler;
  readonly onAdvance: AdvanceHandler;
}) {
  const action = ADVANCE_ACTION[order.order_type];
  // Nur markiert, ohne Aktion: Quittieren kommt später; hier sieht die Annahme nur, dass es aussteht.
  const unacknowledged = order.channel === 'voice' && !order.acknowledged;
  // ISO-Daten lassen sich als Zeichenkette vergleichen.
  const fromEarlierDay = order.business_date < businessDay;
  return (
    <li className={unacknowledged ? 'row row--ack' : 'row'}>
      <RowOpenButton id={order.id} orderNumber={order.order_number} onOpen={onOpen} />
      <span className="row__no">{order.order_number}</span>
      <span className="row__who">
        {order.contact_name ?? 'Gast ohne Namen'}
        {order.delivery_address !== null ? (
          <span className="row__addr">{formatListAddress(order.delivery_address)}</span>
        ) : null}
      </span>
      <span className="row__sum">{formatCents(order.total_cents)}</span>
      <span className="row__sub">
        {unacknowledged ? <span className="is-ack">KI · noch nicht quittiert · </span> : null}
        {ORDER_TYPE_LABEL[order.order_type]}
        {unacknowledged ? null : ` · ${CHANNEL_LABEL[order.channel]}`}
        {` · Eingang ${formatClock(order.received_at, timezone)}`}
        {fromEarlierDay ? <span className="is-info"> · Vortag</span> : null}
      </span>
      <span className="row__act">
        <button
          type="button"
          className="btn btn--primary"
          aria-haspopup="dialog"
          onClick={(event) =>
            onAdvance(
              { id: order.id, orderNumber: order.order_number, orderType: order.order_type },
              event.currentTarget,
            )
          }
        >
          {action.label}
          <span className="visually-hidden">, Bestellung {order.order_number}</span>
        </button>
      </span>
    </li>
  );
}
