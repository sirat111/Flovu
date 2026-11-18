import { useEffect, useId, useRef } from 'react';
import type { OrderDetail, OrderDetailAddress } from '@fluvo/schemas';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { CalendarIcon } from '../icons';
import { shortDay, todayIn } from '../new-order/time-text';
import { AddressMark } from './AddressMark';
import {
  CHANNEL_LABEL,
  ORDER_TYPE_LABEL,
  formatCents,
  formatClock,
  formatDue,
  formatStreetLine,
  offerLineText,
} from './format';
import { REASON_LABEL } from './reason-labels';
import { STATUS_LABEL } from './status-labels';
import { shownVariantName } from '../new-order/line-choices';

// Inhalt eines Bestell-Detailblatts, gemeinsam für das Blatt der Übersicht und das der Seite „Heute“:
// Stand, Positionen, Summen, Kunde — und die Fehlerfläche, wenn das Detail nicht geladen werden konnte.
// Alle Beträge kommen vom Server und werden nur formatiert.

export type FailureKind = 'network' | 'timeout' | 'error';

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

// Bei Ausfall hilft ein neuer Versuch nicht: statt des Knopfs sagt der Text, wann es wieder geht. Nach der
// Rückkehr ist der Knopf wieder da; das Blatt lädt nicht von selbst.
const OUTAGE_DETAIL: Record<'offline' | 'degraded', string> = {
  offline: FAILURE_TEXT.network.detail,
  degraded:
    'Die Bestellung ließ sich nicht laden. Sobald der Server wieder antwortet, erneut versuchen.',
};

// Fehlerfläche im Blatt: beim Erscheinen Fokus auf ihre Überschrift, damit sie angesagt wird und der
// Fokus nicht mit dem verschwundenen Knopf auf die Seite fällt.
export function SheetError({
  failure,
  onRetry,
  connection = 'online',
}: {
  readonly failure: FailureKind;
  readonly onRetry: () => void;
  // Verbindungszustand der App; ohne Angabe online.
  readonly connection?: ConnectionStatus;
}) {
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  const outage = connection === 'offline' || connection === 'degraded' ? connection : null;
  // Verschwindet der Knopf mit dem Fokus, bleibt der Fokus im Blatt; ein Fokus anderswo bleibt, wo er ist.
  useEffect(() => {
    if (outage !== null && document.activeElement === document.body) headingRef.current?.focus();
  }, [outage, headingRef]);
  const text = FAILURE_TEXT[failure];
  return (
    <section className="sheet__state" aria-labelledby={titleId}>
      <h3 id={titleId} ref={headingRef} tabIndex={-1}>
        {text.title}
      </h3>
      <p>{outage === null ? text.detail : OUTAGE_DETAIL[outage]}</p>
      {outage === null ? (
        <div className="empty__acts">
          <button type="button" className="btn btn--primary" onClick={onRetry}>
            Erneut versuchen
          </button>
        </div>
      ) : null}
    </section>
  );
}

// Angezeigt wird der Ort, damit man die Richtung sieht (Prototyp shared/data.js); ohne Ortsteil die PLZ.
// Die PLZ ist im Detail immer da, darum bleibt die Zeile auch ohne Straße und Hausnummer nie leer.
export function formatDetailAddress(address: OrderDetailAddress): string {
  const place = address.city_district ?? address.postal_code;
  const streetLine = formatStreetLine(address);
  return streetLine === '' ? place : `${streetLine}, ${place}`;
}

// Stand mit Art, Kanal und Zeiten: steht in jedem Blatt zuerst.
export function DetailStatus({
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
  // Bei einer Vorbestellung nennt der Hinweis darunter Tag und Zeit.
  if (order.due_at !== null && order.ended_at === null && !order.is_preorder) {
    facts.push(formatDue(order.due_at, timezone));
  }
  if (order.ended_at !== null) facts.push(`Ende ${formatClock(order.ended_at, timezone)}`);
  if (order.reason_code !== null) facts.push(REASON_LABEL[order.reason_code]);
  return (
    <p className="st">
      {STATUS_LABEL[order.status]}
      <small>{facts.join(' · ')}</small>
    </p>
  );
}

// Positionen, Summen und Kunde.
export function DetailBreakdown({ order }: { readonly order: OrderDetail }) {
  const customer = order.customer;
  return (
    <>
      <ul className="lines" aria-label="Positionen">
        {order.positions.map((position) => (
          <li key={position.position_no}>
            <span>{position.quantity}×</span>
            <span>
              {position.item_number !== null ? `${position.item_number} ` : null}
              {position.item_name}
              {/* Größe ohne „Standard“, die Pflicht-Auswahl nur mit ihrem Namen, ohne „+“ (ADR 0055). */}
              {[shownVariantName(position.variant_name), ...position.choices.map((c) => c.name)]
                .filter((part) => part !== null)
                .map((part) => `, ${part}`)
                .join('')}
              {/* Der eingefrorene Stand, nie das heutige Angebot (ADR 0065 Punkt 4). */}
              {position.offer !== null ? (
                <small>{offerLineText(position.offer, position.unit_price_cents)}</small>
              ) : null}
              {position.removals.length > 0 ? (
                <small>{position.removals.map((removal) => `− ${removal.name}`).join(', ')}</small>
              ) : null}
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
              {position.credit_cents > 0 ? (
                <small>Ausgleich −{formatCents(position.credit_cents)}</small>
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
        {order.manual_total !== null ? (
          <>
            <span>Berechnet</span>
            <span>{formatCents(order.manual_total.computed_total_cents)}</span>
          </>
        ) : null}
        <span className="total">
          {order.manual_total !== null ? 'Gesamtpreis von Hand' : 'Summe'}
        </span>
        <span className="total">{formatCents(order.total_cents)}</span>
      </div>
      {customer !== null ? (
        <div className="who">
          {/* Für Vorleser eine Überschrift: der Block ist sonst nur eine Folge von Zeilen. */}
          <h3 className="visually-hidden">Kunde</h3>
          <p>{customer.contact_name ?? 'ohne Namen'}</p>
          {customer.contact_phone !== null ? <p>{customer.contact_phone}</p> : null}
          {customer.address !== null ? (
            <p>
              {formatDetailAddress(customer.address)}
              {customer.address.floor !== null ? ` · ${customer.address.floor}` : null}
              <AddressMark pending={order.delivery_address_pending} address={customer.address} />
            </p>
          ) : null}
          {customer.note !== null ? <p className="ordernote">{customer.note}</p> : null}
        </div>
      ) : null}
    </>
  );
}

export function DetailContent({
  order,
  timezone,
}: {
  readonly order: OrderDetail;
  readonly timezone: string;
}) {
  return (
    <>
      <DetailStatus order={order} timezone={timezone} />
      {order.is_preorder && order.due_at !== null ? (
        <div className="note note--info">
          <CalendarIcon />
          <div>
            <b>Vorbestellung</b>
            <span>
              {shortDay(todayIn(Date.parse(order.due_at), timezone))} ·{' '}
              {formatDue(order.due_at, timezone)}
            </span>
          </div>
        </div>
      ) : null}
      <DetailBreakdown order={order} />
    </>
  );
}
