import { useId, type ReactNode } from 'react';
import type { Channel, OpenOrderListItem } from '@fluvo/schemas';
import { COMMANDS_BLOCKED_ID } from '../connectivity/outage-notice';
import { AiIcon, OrderTypeIcon } from '../icons';
import { ADVANCE_ACTION, UNLOCKED, type CommandLock, type OrderTarget } from './end-actions';
import { ORDER_TYPE_LABEL, formatCents, formatClock, formatListAddress } from './format';
import { needsAcknowledgement } from './needs-ack';
import { ManualTotalMark } from './ManualTotalMark';

// Drei Spalten wie im Prototyp: zuerst „Quittieren" für alles, was noch nicht quittiert ist, danach
// nach Bestellart „Abholung und Mitnehmen" und „Lieferungen" (im Piloten gibt es nur einen offenen
// Zustand, K3). Eine unquittierte Bestellung steht nur in „Quittieren", damit sie nicht doppelt
// erscheint. Jede Marke steht als Wort in der Zeile, Farbe kommt nur dazu. Die Zeile nennt nur, was die
// Spalte nicht schon sagt: die Bestellart sichtbar nur in „Abholung und Mitnehmen", in „Quittieren" für
// Vorleser, denn dort sagt die Spalte sie nicht. Die Reihenfolge der Zeilen ist die des Servers. Jede Zeile öffnet über einen Knopf das Detail-Blatt; der Knopf rechts quittiert
// mit einem Tipp oder beendet nach einer Rückfrage (die stellt die Übersicht).

// Nur die KI-Bestellung trägt in „Quittieren“ eine Marke; `Record` über die Kanal-Union, damit ein neuer
// Kanal hier entschieden werden muss.
const ACK_CHANNEL_MARK: Readonly<Record<Channel, string | null>> = {
  voice: 'KI',
  manual: null,
};

export type OpenOrderHandler = (id: string, orderNumber: string, trigger: HTMLElement) => void;
export type AdvanceHandler = (target: OrderTarget, trigger: HTMLElement) => void;
export type AcknowledgeHandler = (id: string, orderNumber: string) => void;

interface ColumnsProps {
  readonly orders: readonly OpenOrderListItem[];
  readonly timezone: string;
  readonly businessDay: string;
  readonly onOpen: OpenOrderHandler;
  readonly onAdvance: AdvanceHandler;
  readonly onAcknowledge: AcknowledgeHandler;
  // Ohne Angabe laeuft kein Befehl.
  readonly lock?: CommandLock;
}

export function OrderColumns(props: ColumnsProps) {
  const { orders } = props;
  const toAcknowledge = orders.filter(needsAcknowledgement);
  const acknowledged = orders.filter((o) => !needsAcknowledgement(o));
  const deliveries = acknowledged.filter((o) => o.order_type === 'delivery');
  const counter = acknowledged.filter((o) => o.order_type !== 'delivery');
  return (
    <div className="lanes">
      <Lane
        {...props}
        className="lane--ack"
        icon={<AiIcon />}
        title="Quittieren"
        emptyText="Alles quittiert. Neue KI-Bestellungen erscheinen hier und oben in der Leiste."
        orders={toAcknowledge}
      />
      <Lane
        {...props}
        className="lane--counter"
        icon={<OrderTypeIcon type="pickup" />}
        title="Abholung und Mitnehmen"
        emptyText="Niemand wartet am Tresen."
        orders={counter}
      />
      <Lane
        {...props}
        className="lane--deliver"
        icon={<OrderTypeIcon type="delivery" />}
        title="Lieferungen"
        emptyText="Keine Lieferung offen."
        orders={deliveries}
      />
    </div>
  );
}

function Lane({
  className,
  icon,
  title,
  emptyText,
  orders,
  timezone,
  businessDay,
  onOpen,
  onAdvance,
  onAcknowledge,
  lock = UNLOCKED,
}: ColumnsProps & {
  readonly className: string;
  readonly icon: ReactNode;
  readonly title: string;
  readonly emptyText: string;
}) {
  const headingId = useId();
  return (
    <section className={`lane ${className}`} aria-labelledby={headingId}>
      <div className="lane__head">
        {icon}
        {/* Fokusziel, wenn die letzte Zeile der Spalte nach einem Befehl verschwindet. */}
        <h2 id={headingId} tabIndex={-1}>
          {title}
        </h2>
        <span className="lane__count">
          {orders.length}
          <span className="visually-hidden">
            {orders.length === 1 ? ' Bestellung' : ' Bestellungen'}
          </span>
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
              onAcknowledge={onAcknowledge}
              lock={lock}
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
  onAcknowledge,
  lock,
}: {
  readonly order: OpenOrderListItem;
  readonly timezone: string;
  readonly businessDay: string;
  readonly onOpen: OpenOrderHandler;
  readonly onAdvance: AdvanceHandler;
  readonly onAcknowledge: AcknowledgeHandler;
  readonly lock: CommandLock;
}) {
  const action = ADVANCE_ACTION[order.order_type];
  const typeWord = ORDER_TYPE_LABEL[order.order_type];
  const channelMark = ACK_CHANNEL_MARK[order.channel];
  // Je Zeile ein Aktionsknopf: erst quittieren, danach beenden.
  const unacknowledged = needsAcknowledgement(order);
  // ISO-Daten lassen sich als Zeichenkette vergleichen.
  const fromEarlierDay = order.business_date < businessDay;
  const busy = lock.acknowledgingId === order.id;
  const disabled = lock.locked || undefined;
  // Den Grund einer Sperre bei Ausfall trägt die Papier-Meldung über der Liste, nicht jede Zeile.
  const describedBy = lock.blockedReason === undefined ? undefined : COMMANDS_BLOCKED_ID;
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
      <span className="row__sum">
        {formatCents(order.total_cents)}
        {order.manual_total ? <ManualTotalMark /> : null}
      </span>
      <span className="row__sub">
        {unacknowledged ? <span className="visually-hidden">{`${typeWord} · `}</span> : null}
        {unacknowledged && channelMark !== null ? (
          <span className="is-ack">{`${channelMark} · `}</span>
        ) : null}
        {!unacknowledged && order.order_type !== 'delivery' ? `${typeWord} · ` : null}
        {`Eingang ${formatClock(order.received_at, timezone)}`}
        {fromEarlierDay ? <span className="is-info"> · Vortag</span> : null}
        {order.delivery_address_pending ? (
          <>
            {' · '}
            <span className="warn-note">Adresse nachtragen</span>
          </>
        ) : null}
      </span>
      <span className="row__act">
        {unacknowledged ? (
          <button
            type="button"
            className="btn btn--attention"
            data-ack-id={order.id}
            aria-busy={busy || undefined}
            aria-disabled={disabled}
            aria-describedby={describedBy}
            onClick={() => onAcknowledge(order.id, order.order_number)}
          >
            {busy ? 'Quittieren läuft…' : 'Quittieren'}
            <span className="visually-hidden">, Bestellung {order.order_number}</span>
          </button>
        ) : (
          <button
            type="button"
            className="btn btn--primary"
            aria-haspopup="dialog"
            aria-disabled={disabled}
            aria-describedby={describedBy}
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
        )}
      </span>
    </li>
  );
}
