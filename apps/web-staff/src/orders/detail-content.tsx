import { Fragment, useEffect, useId, useRef } from 'react';
import {
  OPEN_STATES,
  type FrozenComboGroup,
  type OrderDetail,
  type OrderDetailAddress,
  type OrderDetailPosition,
  type OptionSnapshot,
} from '@fluvo/schemas';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { CalendarIcon } from '../icons';
import { shortDay, todayIn } from '../new-order/time-text';
import { AddressMark } from './AddressMark';
import { WITHOUT_PHONE_MARK, isUnreachable } from './call-marks';
import { IncludedMark, withComboGroups } from './combo-lines';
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
  id,
}: {
  readonly order: OrderDetail;
  readonly timezone: string;
  // Damit ein Blatt sich mit dem Stand beschreiben kann (`aria-describedby`).
  readonly id?: string | undefined;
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
    <p className="st" id={id}>
      {STATUS_LABEL[order.status]}
      {/* Trennt Stand und Fakten auch im berechneten Text (Beschreibung eines Blatts), unabhängig vom CSS. */}{' '}
      <small>{facts.join(' · ')}</small>
    </p>
  );
}

// Ein Extra wie eingefroren. In einem Teil einer Kombi nur „+ Name“: sein Aufpreis steckt schon im Betrag rechts, der
// sonst doppelt stünde (Prototyp annahme-uebersicht, „Kombi · Detail“); ein inklusiver Belag trägt sein Kennzeichen.
// Ohne Kombi wie bisher mit dem Aufpreis am Extra.
function OptionText({
  option,
  inCombo,
}: {
  readonly option: OptionSnapshot;
  readonly inCombo: boolean;
}) {
  if (inCombo) {
    return (
      <>
        {`+ ${option.name}`}
        {option.included === true ? <IncludedMark /> : null}
      </>
    );
  }
  return option.surcharge_cents > 0 ? (
    <>{`${option.name} (+${formatCents(option.surcharge_cents)})`}</>
  ) : (
    <>{option.name}</>
  );
}

// Gericht mit allem, was darunter steht; gleich für eine Position mit und ohne Kombi.
function PositionText({
  position,
  inCombo,
}: {
  readonly position: OrderDetailPosition;
  readonly inCombo: boolean;
}) {
  return (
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
          {position.options.map((option, index) => (
            <Fragment key={index}>
              {index > 0 ? ', ' : null}
              <OptionText option={option} inCombo={inCombo} />
            </Fragment>
          ))}
        </small>
      ) : null}
      {position.credit_cents > 0 ? (
        <small>Ausgleich −{formatCents(position.credit_cents)}</small>
      ) : null}
      {position.note !== null ? <small className="itemnote">Notiz: {position.note}</small> : null}
    </span>
  );
}

// Eine Kombi als Block (ADR 0065, Nachtrag 2026-11-19): Name und Kombipreis, darunter ihre Teile mit dem, was ihre
// Zeile obendrauf trägt, wie der Server es nennt. Ohne Aufpreis bleibt die Betragsspalte leer; ein Vorleser hört dort
// „im Kombipreis“.
function ComboBlock({
  group,
  parts,
}: {
  readonly group: FrozenComboGroup;
  readonly parts: readonly OrderDetailPosition[];
}) {
  const onTop = new Map(group.positions.map((part) => [part.position_no, part.on_top_cents]));
  return (
    <li className="lines__combo">
      <div className="lines__combohead">
        <b>
          <span className="lines__comboword">Kombi</span> {group.name}
        </b>
        <span>{formatCents(group.combo_price_cents)}</span>
      </div>
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- Safari mit VoiceOver lässt Listen mit list-style: none sonst fallen */}
      <ul className="lines lines--parts" role="list" aria-label={`Teile der Kombi ${group.name}`}>
        {parts.map((position) => {
          // Immer gesetzt: die Teile stammen aus genau dieser Gruppe.
          const onTopCents = onTop.get(position.position_no) ?? 0;
          return (
            <li key={position.position_no}>
              <span>{position.quantity}×</span>
              <PositionText position={position} inCombo />
              <span>
                {onTopCents > 0 ? (
                  `+${formatCents(onTopCents)}`
                ) : (
                  <span className="visually-hidden">im Kombipreis</span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </li>
  );
}

// Positionen, Summen und Kunde.
export function DetailBreakdown({ order }: { readonly order: OrderDetail }) {
  const customer = order.customer;
  const entries = withComboGroups(order.positions, order.combo_groups, (group) =>
    group.positions.map((part) => part.position_no),
  );
  return (
    <>
      {/* `role="list"`: Safari mit VoiceOver lässt eine Liste mit `list-style: none` sonst als Liste
          fallen; das Tablet der Annahme kann ein iPad sein. */}
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- siehe Kommentar oben (Safari/VoiceOver) */}
      <ul className="lines" role="list" aria-label="Positionen">
        {entries.map((entry) =>
          entry.kind === 'combo' ? (
            <ComboBlock
              key={`combo-${entry.group.group_no}`}
              group={entry.group}
              parts={entry.parts}
            />
          ) : (
            <li key={entry.position.position_no}>
              <span>{entry.position.quantity}×</span>
              <PositionText position={entry.position} inCombo={false} />
              <span>{formatCents(entry.position.line_total_cents)}</span>
            </li>
          ),
        )}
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
      {order.customer_data_erased === true ? (
        // Über den Löschweg entfernt (ADR 0066): offen gesagt, damit der Beleg nicht wie ein Fehler aussieht.
        <div className="who">
          <h3 className="visually-hidden">Kunde</h3>
          <p>Kundendaten gelöscht</p>
        </div>
      ) : customer !== null ? (
        <div className="who">
          {/* Für Vorleser eine Überschrift: der Block ist sonst nur eine Folge von Zeilen. */}
          <h3 className="visually-hidden">Kunde</h3>
          <p>{customer.contact_name ?? 'ohne Namen'}</p>
          {customer.contact_phone !== null ? (
            <p>{customer.contact_phone}</p>
          ) : isUnreachable(order.channel, order.order_type === 'delivery') ? (
            // Beendet ist es nur noch eine Tatsache, keine Warnung.
            <p>
              <span className={OPEN_STATES.includes(order.status) ? 'warn-note' : 'who__sub'}>
                {WITHOUT_PHONE_MARK}
              </span>
            </p>
          ) : null}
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
