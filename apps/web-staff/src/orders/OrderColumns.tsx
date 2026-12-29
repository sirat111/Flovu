import { Fragment, useId, type ReactNode } from 'react';
import type { Channel, OpenOrderListItem } from '@fluvo/schemas';
import { AiIcon, CalendarIcon, ClockIcon, OrderTypeIcon } from '../icons';
import { shortDay, todayIn } from '../new-order/time-text';
import {
  ADVANCE_ACTION,
  UNLOCKED,
  blockedReasonIdOf,
  sheetPopupOf,
  type CommandLock,
  type OrderTarget,
} from './end-actions';
import { ORDER_TYPE_LABEL, formatCents, formatClock, formatDue, formatListAddress } from './format';
import { needsAcknowledgement } from './needs-ack';
import { ManualTotalMark } from './ManualTotalMark';
import { callMarksOf } from './call-marks';
import { REPRINT_NOTICE_MARK, ReprintNoticeMark } from './ReprintNoticeMark';
import { dueSoonText, timeMarksOf, type OrderClock } from './order-clock';

// Drei Spalten wie im Prototyp: zuerst „Quittieren" für alles, was noch nicht quittiert ist, danach
// nach Bestellart „Abholung und Mitnehmen" und „Lieferungen" (im Piloten gibt es nur einen offenen
// Zustand, K3). Eine unquittierte Bestellung steht nur in „Quittieren", damit sie nicht doppelt
// erscheint. Vorbestellungen stehen darunter über die volle Breite, getrennt nach „Heute fällig" und „Später",
// weil ihre nächste Handlung erst zur Wunschzeit kommt (FA-05 1c). Jede Marke steht als Wort in der Zeile, Farbe
// kommt nur dazu. Die Zeile nennt nur, was die Spalte nicht schon sagt: die Bestellart sichtbar nur in „Abholung und
// Mitnehmen" und bei den Vorbestellungen, in „Quittieren" für Vorleser, denn dort sagt die Spalte sie nicht. Die
// Reihenfolge der Spalten ist die des Servers, die Vorbestellungen stehen nach ihrer Zeit. Jede Zeile öffnet über
// einen Knopf das Detail-Blatt; der Knopf rechts quittiert mit einem Tipp oder beendet nach einer Rückfrage (die
// stellt die Übersicht).

// Was ohne Personal hereinkam, trägt in „Quittieren“ eine Marke; `Record` über die Kanal-Union, damit ein neuer
// Kanal hier entschieden werden muss.
const ACK_CHANNEL_MARK: Readonly<Record<Channel, string | null>> = {
  voice: 'KI',
  manual: null,
  website: 'Website',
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
  // Uhr des Servers; ohne sie steht nur die zugesagte Zeit da, keine Marke dazu.
  readonly clock?: OrderClock | undefined;
  // Neuladen gescheitert, Ausfall oder keine Live-Meldung: Die Liste kann eine neue Bestellung noch nicht kennen.
  readonly listOutdated?: boolean;
}

// Eine Liste, die nicht aktuell ist, behauptet nicht, alles sei quittiert.
const ALL_ACKNOWLEDGED =
  'Alles quittiert. Neue KI-Bestellungen erscheinen hier und oben in der Leiste.';
const MAYBE_NOT_ACKNOWLEDGED = 'Liste nicht aktuell. Neue KI-Bestellungen können hier fehlen.';

// ISO-Zeiten lassen sich als Zeichenkette vergleichen.
function byDueTime(a: OpenOrderListItem, b: OpenOrderListItem): number {
  return (a.due_at ?? '').localeCompare(b.due_at ?? '');
}

export function OrderColumns(props: ColumnsProps) {
  const { orders, businessDay, listOutdated = false } = props;
  const toAcknowledge = orders.filter(needsAcknowledgement);
  const acknowledged = orders.filter((o) => !needsAcknowledgement(o));
  const immediate = acknowledged.filter((o) => !o.is_preorder);
  const deliveries = immediate.filter((o) => o.order_type === 'delivery');
  const counter = immediate.filter((o) => o.order_type !== 'delivery');
  const preorders = acknowledged.filter((o) => o.is_preorder).sort(byDueTime);
  const later = preorders.filter((o) => o.business_date > businessDay);
  const dueToday = preorders.filter((o) => o.business_date <= businessDay);
  return (
    <div className="lanes">
      <Lane
        {...props}
        className="lane--ack"
        icon={<AiIcon />}
        title="Quittieren"
        emptyText={listOutdated ? MAYBE_NOT_ACKNOWLEDGED : ALL_ACKNOWLEDGED}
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
      {preorders.length > 0 ? <PreorderLane {...props} dueToday={dueToday} later={later} /> : null}
    </div>
  );
}

function CountBadge({ count }: { readonly count: number }) {
  return (
    <span className="lane__count">
      {count}
      <span className="visually-hidden">{count === 1 ? ' Bestellung' : ' Bestellungen'}</span>
    </span>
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
  clock,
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
        <CountBadge count={orders.length} />
      </div>
      {orders.length > 0 ? (
        <ul className="rows">
          {orders.map((order) => (
            <OrderRow
              key={order.id}
              order={order}
              timezone={timezone}
              businessDay={businessDay}
              clock={clock}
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

function PreorderLane(
  props: ColumnsProps & {
    readonly dueToday: readonly OpenOrderListItem[];
    readonly later: readonly OpenOrderListItem[];
  },
) {
  const { dueToday, later } = props;
  const headingId = useId();
  const count = dueToday.length + later.length;
  return (
    <section className="lane lane--pre" aria-labelledby={headingId}>
      <div className="lane__head">
        <CalendarIcon />
        <h2 id={headingId} tabIndex={-1}>
          Vorbestellungen
        </h2>
        <CountBadge count={count} />
      </div>
      <div className="pre">
        <PreorderPart
          {...props}
          title="Heute fällig"
          list={dueToday}
          emptyText="Heute ist keine fällig."
        />
        <PreorderPart
          {...props}
          title="Später"
          list={later}
          emptyText="Für später liegt nichts vor."
        />
      </div>
    </section>
  );
}

function PreorderPart({
  title,
  list,
  emptyText,
  timezone,
  businessDay,
  clock,
  onOpen,
  onAdvance,
  onAcknowledge,
  lock = UNLOCKED,
}: ColumnsProps & {
  readonly title: string;
  readonly list: readonly OpenOrderListItem[];
  readonly emptyText: string;
}) {
  const headingId = useId();
  return (
    <div className="pre__part">
      <h3 className="pre__title" id={headingId}>
        {title}
        <CountBadge count={list.length} />
      </h3>
      {list.length > 0 ? (
        <ul className="rows" aria-labelledby={headingId}>
          {list.map((order) => (
            <OrderRow
              key={order.id}
              order={order}
              timezone={timezone}
              businessDay={businessDay}
              clock={clock}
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
    </div>
  );
}

// Knopf über der ganzen Zeile (Baustein .row__open); der Name nennt die Bestellung für Vorleser und einen offenen
// Pflicht-Hinweis.
export function RowOpenButton({
  id,
  orderNumber,
  onOpen,
  noticeOpen = false,
  printedUnacknowledged = false,
}: {
  readonly id: string;
  readonly orderNumber: string;
  readonly onOpen: OpenOrderHandler;
  readonly noticeOpen?: boolean;
  readonly printedUnacknowledged?: boolean;
}) {
  const marks = [
    printedUnacknowledged ? PRINTED_UNACKNOWLEDGED_MARK : null,
    noticeOpen ? REPRINT_NOTICE_MARK : null,
  ].filter((mark) => mark !== null);
  return (
    <button
      type="button"
      className="row__open"
      aria-haspopup="dialog"
      data-open-id={id}
      onClick={(event) => onOpen(id, orderNumber, event.currentTarget)}
    >
      <span className="visually-hidden">
        {[`Bestellung ${orderNumber} öffnen`, ...marks].join(', ')}
      </span>
    </button>
  );
}

const PRINTED_UNACKNOWLEDGED_MARK = 'unquittiert gedruckt';
// Nur, solange noch quittiert werden muss.
function isPrintedUnacknowledged(order: OpenOrderListItem): boolean {
  return order.printed_unacknowledged === true && needsAcknowledgement(order);
}

// Aufforderungen in der Zeile, als Wort: unquittiert gedruckt, ohne Rufnummer, vielleicht doppelt, Adresse nachtragen,
// Fahrer-Bon prüfen.
function RowFlags({ order }: { readonly order: OpenOrderListItem }) {
  return (
    <>
      {isPrintedUnacknowledged(order) ? (
        <>
          {' · '}
          <span className="warn-note" aria-hidden="true">
            {PRINTED_UNACKNOWLEDGED_MARK}
          </span>
        </>
      ) : null}
      {callMarksOf(order).map((mark) => (
        <Fragment key={mark}>
          {' · '}
          <span className="warn-note">{mark}</span>
        </Fragment>
      ))}
      {order.delivery_address_pending ? (
        <>
          {' · '}
          <span className="warn-note">Adresse nachtragen</span>
        </>
      ) : null}
      {order.reprint_notice_open === true ? (
        <>
          {' · '}
          <ReprintNoticeMark named />
        </>
      ) : null}
    </>
  );
}

function rowClass(unacknowledged: boolean, late: boolean, soon: boolean): string {
  return [
    'row',
    unacknowledged ? 'row--ack' : null,
    late ? 'row--late' : null,
    soon ? 'row--soon' : null,
  ]
    .filter((part) => part !== null)
    .join(' ');
}

function OrderRow({
  order,
  timezone,
  businessDay,
  clock,
  onOpen,
  onAdvance,
  onAcknowledge,
  lock,
}: {
  readonly order: OpenOrderListItem;
  readonly timezone: string;
  readonly businessDay: string;
  readonly clock: OrderClock | undefined;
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
  const describedBy = blockedReasonIdOf(lock);
  const marks = timeMarksOf(order, clock, businessDay);
  const late = !unacknowledged && marks.overdueMinutes > 0;
  const soon = !unacknowledged && marks.soonMinutes !== null;
  const dueDay =
    marks.later && order.due_at !== null
      ? `${shortDay(todayIn(Date.parse(order.due_at), timezone))} · `
      : '';
  return (
    <li className={rowClass(unacknowledged, late, soon)}>
      <RowOpenButton
        id={order.id}
        orderNumber={order.order_number}
        onOpen={onOpen}
        noticeOpen={order.reprint_notice_open === true}
        printedUnacknowledged={isPrintedUnacknowledged(order)}
      />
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
        {!unacknowledged && (order.order_type !== 'delivery' || order.is_preorder)
          ? `${typeWord} · `
          : null}
        {soon && marks.soonMinutes !== null ? (
          <>
            <span className="is-soon">
              <ClockIcon />
              {dueSoonText(marks.soonMinutes)}
            </span>
            {' · '}
          </>
        ) : null}
        {late ? (
          <span className="is-late">{`${marks.overdueMinutes} Min über der Zeit`}</span>
        ) : null}
        {late ? null : order.due_at === null ? (
          `Eingang ${formatClock(order.received_at, timezone)}`
        ) : (
          <span>{`${dueDay}${formatDue(order.due_at, timezone)}`}</span>
        )}
        {order.is_preorder ? (
          <>
            {' · '}
            <span className="is-info">Vorbestellung</span>
          </>
        ) : null}
        {fromEarlierDay ? <span className="is-info"> · Vortag</span> : null}
        <RowFlags order={order} />
      </span>
      <span className="row__act">
        {marks.later && !unacknowledged ? (
          <button
            type="button"
            className="btn"
            aria-haspopup="dialog"
            onClick={(event) => onOpen(order.id, order.order_number, event.currentTarget)}
          >
            Ansehen
            <span className="visually-hidden">, Bestellung {order.order_number}</span>
          </button>
        ) : unacknowledged ? (
          <button
            type="button"
            className="btn btn--attention"
            data-ack-id={order.id}
            data-tap-moves=""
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
            aria-haspopup={sheetPopupOf(lock)}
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
