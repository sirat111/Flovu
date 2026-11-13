import type { OrderDetail } from '@fluvo/schemas';
import { TrashIcon } from '../icons';
import { placeLabel } from '../new-order/DeliveryFields';
import type { DraftStep } from '../new-order/order-draft';
import { GONE_INGREDIENT_TEXT } from '../new-order/WithoutSection';
import {
  addressChanged,
  zoneToChoose,
  type AmendTicket,
  type GoneLine,
  type GoneReason,
} from './amend-ticket';

// Kopf des Zettels der Ansicht „Bestellung ändern“: Kontakt nur zum Lesen (ADR 0006), die Adresse mit ihren
// Hinweisen und darunter, was nicht mehr auf der Karte steht.

const CONTACT_TEXT = 'Kontakt hier nur zum Lesen.';
const GAP_TEXT = 'Adresse nachtragen: im Detailblatt der Übersicht.';
const ZONE_FLAG_TEXT = 'Zone neu wählen: Die Zone der Bestellung wird nicht mehr angeboten.';

const GONE_REASON_TEXT: Readonly<Record<GoneReason, string>> = {
  item: 'Artikel nicht mehr auf der Karte',
  variant: 'Größe nicht mehr auf der Karte',
  extra: 'Extra nicht mehr auf der Karte',
  ingredient: GONE_INGREDIENT_TEXT,
};

export function AmendTicketHead({
  customer,
  ticket,
  step,
  locked,
  onChangeAddress,
  onRemoveGone,
}: {
  readonly customer: OrderDetail['customer'];
  readonly ticket: AmendTicket;
  readonly step: DraftStep;
  readonly locked: boolean;
  readonly onChangeAddress: () => void;
  readonly onRemoveGone: (line: GoneLine) => void;
}) {
  const { draft } = ticket;
  const addressLine = whoAddress(ticket);
  const gap = ticket.origin.addressGap && draft.orderType === 'delivery';
  const zoneFlag = zoneToChoose(ticket);
  return (
    <div className="who ticket__who">
      {customer?.contact_name === null || customer?.contact_name === undefined ? null : (
        <p>{customer.contact_name}</p>
      )}
      {customer?.contact_phone === null || customer?.contact_phone === undefined ? null : (
        <p>{customer.contact_phone}</p>
      )}
      {addressLine === null && !gap ? null : (
        <p className="who__addr">
          <span>
            {addressLine ?? 'ohne Adresse'}
            {addressChanged(ticket) ? (
              <>
                {' '}
                <b className="who__new">neu</b>
              </>
            ) : null}
            {gap ? <span className="warn-note ticket__flag">{GAP_TEXT}</span> : null}
            {zoneFlag ? <span className="warn-note ticket__flag">{ZONE_FLAG_TEXT}</span> : null}
          </span>
          {step === 'items' && !gap && !locked ? (
            <button type="button" className="btn" onClick={onChangeAddress}>
              {/* Der ganze Name in einem Stück: Ein versteckter Zusatz allein bekäme in Chrome ein Leerzeichen
                  davor, weil der Baustein ihn absolut setzt. */}
              <span aria-hidden="true">Ändern</span>
              <span className="visually-hidden">Ändern: Adresse</span>
            </button>
          ) : null}
        </p>
      )}
      <p className="form__hint">{CONTACT_TEXT}</p>
      <GoneLines gone={ticket.gone} onRemove={onRemoveGone} />
    </div>
  );
}

function GoneLines({
  gone,
  onRemove,
}: {
  readonly gone: AmendTicket['gone'];
  readonly onRemove: (line: GoneLine) => void;
}) {
  if (gone.length === 0) return null;
  return (
    <ul className="cart amend__gone" aria-label="Nicht mehr auf der Karte">
      {gone.map((line) => (
        <li key={line.id} className="cart__line">
          <span className="qty__n">{line.quantity}</span>
          <div className="cart__what">
            <span className="cart__name">{line.label}</span>
            <small className="cart__off">{GONE_REASON_TEXT[line.reason]}</small>
            {line.extras.length === 0 ? null : <small>{line.extras.join(', ')}</small>}
            {line.note === '' ? null : <small className="itemnote">Notiz: {line.note}</small>}
          </div>
          <button type="button" className="btn" onClick={() => onRemove(line)}>
            <TrashIcon />
            <span className="visually-hidden">Entfernen: {line.label}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function whoAddress(ticket: AmendTicket): string | null {
  const { draft } = ticket;
  if (draft.orderType !== 'delivery') return null;
  const { street, houseNumber, floor, place } = draft.address;
  // Ist die Zone neu zu wählen (ADR 0053), steht die Adresse ohne Zone da; den Grund sagt ein eigener Hinweis.
  if (place === null && !zoneToChoose(ticket)) return null;
  const line = [
    `${street.trim()} ${houseNumber.trim()}`.trim(),
    place === null ? '' : placeLabel(place),
  ]
    .filter((part) => part !== '')
    .join(', ');
  return floor.trim() === '' ? line : `${line} · ${floor.trim()}`;
}
