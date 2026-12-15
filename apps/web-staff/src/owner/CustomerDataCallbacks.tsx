import type { CustomerDataCallbackTicket } from '@fluvo/schemas';
import { REASON_TEXT } from '../callbacks/callback-texts';
import { CustomerFact } from './CustomerFact';
import {
  addressLine,
  countText,
  DISHES_MISSING_TEXT,
  formatDay,
  localTime,
} from './customer-data-text';

// Rückrufe der Telefon-KI in der Auskunft (ADR 0074). Was jemand bestellen wollte, schickt der Server nur als Zahl; ob
// die Auskunft die Gerichte nennen muss, ist offen (Q10).

function CallbackRecord({
  ticket,
  timezone,
}: {
  readonly ticket: CustomerDataCallbackTicket;
  readonly timezone: string;
}) {
  const at = (iso: string) => `${formatDay(iso, timezone)}, ${localTime(iso, timezone)}`;
  return (
    <li className="record">
      <h4>
        Rückruf vom {at(ticket.created_at)}{' '}
        <span className="record__meta">
          · {ticket.resolved_at === null ? 'noch offen' : `erledigt ${at(ticket.resolved_at)}`}
        </span>
      </h4>
      <dl className="facts">
        <CustomerFact label="Grund" value={REASON_TEXT[ticket.reason]} />
        <CustomerFact label="Name" value={ticket.contact_name} />
        <CustomerFact label="Rufnummer" value={ticket.callback_phone} />
        <CustomerFact label="Adresse" value={addressLine(ticket)} />
        <CustomerFact
          label="Gewünscht"
          value={
            ticket.item_count === 0 ? null : countText(ticket.item_count, 'Position', 'Positionen')
          }
        />
      </dl>
    </li>
  );
}

export function CallbackRecords({
  tickets,
  timezone,
}: {
  readonly tickets: readonly CustomerDataCallbackTicket[];
  readonly timezone: string;
}) {
  if (tickets.length === 0) return null;
  return (
    <>
      <h3 className="form__title">Rückrufe</h3>
      <ul className="records">
        {tickets.map((ticket) => (
          <CallbackRecord key={ticket.ticket_id} ticket={ticket} timezone={timezone} />
        ))}
      </ul>
      {tickets.some((ticket) => ticket.item_count > 0) ? (
        <p className="panel__hint">{DISHES_MISSING_TEXT}</p>
      ) : null}
    </>
  );
}
