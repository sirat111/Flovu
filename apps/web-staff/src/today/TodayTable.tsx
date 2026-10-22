import type { Channel, DayOrderListItem } from '@fluvo/schemas';
import {
  ORDER_TYPE_LABEL,
  formatBusinessDay,
  formatCents,
  formatClock,
  formatListAddress,
} from '../orders/format';
import { needsAcknowledgement } from '../orders/needs-ack';
import { REASON_LABEL } from '../orders/reason-labels';
import { ENDED_WITHOUT_HANDOVER_LABEL, STATUS_LABEL } from '../orders/status-labels';
import { countWords } from './count-words';

// Tabelle der Seite „Heute“ (Prototyp annahme-heute): Nr. · Eingang · Art · Kunde · Stand · Summe in der
// Reihenfolge des Servers (neueste zuerst). Der Stand steht als Wort mit Zeit oder Grund da, die Farbe
// nur zusätzlich. Name und Adresse auch bei beendeten Bestellungen, weil eine Rückfrage sie braucht. In
// dieser Fassung ist keine Zeile antippbar; die Nummer ist reiner Text. Alle Werte kommen vom Server,
// hier wird nur formatiert (Regel 5).

// Nur die KI-Bestellung trägt eine Marke; `Record` über die Kanal-Union, damit ein neuer Kanal hier
// entschieden werden muss.
const CHANNEL_MARK: Readonly<Record<Channel, string>> = {
  voice: ' · KI',
  manual: '',
};

interface StateText {
  readonly tone: 'open' | 'attention' | 'done' | 'cancelled' | 'unpaid';
  readonly word: string;
  readonly sub: string | null;
}

function stateOf(order: DayOrderListItem, timezone: string): StateText {
  const end = order.ended_at === null ? null : formatClock(order.ended_at, timezone);
  const reason = order.reason_code === null ? null : REASON_LABEL[order.reason_code];
  switch (order.status) {
    case 'received':
      return needsAcknowledgement(order)
        ? { tone: 'attention', word: STATUS_LABEL.received, sub: 'Noch nicht quittiert' }
        : { tone: 'open', word: STATUS_LABEL.received, sub: null };
    case 'delivered':
    case 'handed_over':
      return { tone: 'done', word: STATUS_LABEL[order.status], sub: end };
    case 'cancelled':
      return {
        tone: 'cancelled',
        word: STATUS_LABEL.cancelled,
        sub: [end, reason].filter((part) => part !== null).join(' · ') || null,
      };
    case 'ended_unpaid':
      // „Sonstiges“ sagt als Wort nichts; dann der allgemeine Stand.
      return {
        tone: 'unpaid',
        word:
          reason === null || order.reason_code === 'sonstiges'
            ? ENDED_WITHOUT_HANDOVER_LABEL
            : reason,
        sub: end,
      };
  }
}

// Ohne Namen heißt die Mitnahme am Tresen „Gast ohne Namen“; bei Lieferung und Abholung fehlt der Name
// nur (Strich, für Vorleser als Wort).
function CustomerName({ order }: { readonly order: DayOrderListItem }) {
  if (order.contact_name !== null) return order.contact_name;
  if (order.order_type === 'takeaway') return 'Gast ohne Namen';
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="visually-hidden">ohne Namen</span>
    </>
  );
}

// Der Kalendertag vor einem Geschäftstag ('YYYY-MM-DD'), in UTC gerechnet, damit keine Zeitzone ihn
// verschiebt.
function previousDay(day: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (match === null) return null;
  const [, year, month, date] = match;
  const previous = new Date(Date.UTC(Number(year), Number(month) - 1, Number(date) - 1));
  return previous.toISOString().slice(0, 10);
}

// Marke einer Bestellung von einem früheren Geschäftstag: „Vortag“ für genau den vorigen, sonst das
// Datum. `null` für Bestellungen des Tages der Antwort.
function earlierDayMark(orderDay: string, businessDate: string): string | null {
  if (orderDay === businessDate) return null;
  return orderDay === previousDay(businessDate) ? 'Vortag' : formatBusinessDay(orderDay);
}

function Customer({
  order,
  timezone,
}: {
  readonly order: DayOrderListItem;
  readonly timezone: string;
}) {
  const time = formatClock(order.received_at, timezone);
  return (
    <td>
      <span className="who__name">
        <CustomerName order={order} />
      </span>
      {order.delivery_address !== null ? (
        <span className="who__sub">{formatListAddress(order.delivery_address)}</span>
      ) : null}
      {/* Schmal fallen Eingang und Art als Spalten weg und stehen hier. */}
      <span className="who__sub who__sub--small">
        {`${ORDER_TYPE_LABEL[order.order_type]}${CHANNEL_MARK[order.channel]} · ${time}`}
      </span>
    </td>
  );
}

function Row({
  order,
  timezone,
  businessDate,
}: {
  readonly order: DayOrderListItem;
  readonly timezone: string;
  readonly businessDate: string;
}) {
  const state = stateOf(order, timezone);
  const mark = earlierDayMark(order.business_date, businessDate);
  return (
    <tr>
      <th scope="row">
        <span className="day__no">{order.order_number}</span>
        {mark !== null ? (
          <>
            <span className="visually-hidden">, </span>
            <small className="day__mark">{mark}</small>
          </>
        ) : null}
      </th>
      <td className="col-time">{formatClock(order.received_at, timezone)}</td>
      <td className="col-type">
        {`${ORDER_TYPE_LABEL[order.order_type]}${CHANNEL_MARK[order.channel]}`}
      </td>
      <Customer order={order} timezone={timezone} />
      <td className={`st st--${state.tone}`}>
        {state.word}
        {state.sub !== null ? <small>{state.sub}</small> : null}
      </td>
      <td className="num">{formatCents(order.total_cents)}</td>
    </tr>
  );
}

export function TodayTable({
  orders,
  timezone,
  businessDate,
  activeFilters,
}: {
  readonly orders: readonly DayOrderListItem[];
  readonly timezone: string;
  // Geschäftstag der Antwort, nicht der Sitzung: daran misst sich „Vortag“.
  readonly businessDate: string;
  // Die gewählten Filter als Wörter; die Überschrift nennt sie, damit die Wahl nicht nur am Knopf steht.
  readonly activeFilters: readonly string[];
}) {
  const caption = [countWords(orders.length), ...activeFilters].join(' · ');
  return (
    <table className="daylist">
      <caption>{`${caption}, neueste zuerst`}</caption>
      <thead>
        <tr>
          <th scope="col">Nr.</th>
          <th scope="col" className="col-time">
            Eingang
          </th>
          <th scope="col" className="col-type">
            Art
          </th>
          <th scope="col">Kunde</th>
          <th scope="col">Stand</th>
          <th scope="col" className="num">
            Summe
          </th>
        </tr>
      </thead>
      <tbody>
        {orders.map((order) => (
          <Row key={order.id} order={order} timezone={timezone} businessDate={businessDate} />
        ))}
      </tbody>
    </table>
  );
}
