import type { OpenOrderListItem } from '@fluvo/schemas';
import { ComingSoon } from '../ComingSoon';
import type { OpenOrderHandler } from './OrderColumns';
import { ORDER_TYPE_LABEL, formatClock, formatListAddress } from './format';

// Jetzt-Leiste (Prototyp annahme-uebersicht, `nowBar()`): die erste unquittierte KI-Bestellung in der
// Reihenfolge des Servers — die App sortiert und urteilt nicht selbst. Groß steht die Eingangszeit
// (eine zugesagte Zeit gibt es noch nicht); daneben nur Nummer, Art und Adresszeile, kein Name und
// kein Preis. Ohne Druck gibt es keine Restzeit bis zum Selbstdruck, deshalb kein Balken. Quittieren
// kommt später.

export interface NowBarProps {
  readonly orders: readonly OpenOrderListItem[];
  readonly timezone: string;
  readonly onOpen: OpenOrderHandler;
}

export function NowBar({ orders, timezone, onOpen }: NowBarProps) {
  if (orders.length === 0) return null;
  const waiting = orders.filter((o) => o.channel === 'voice' && !o.acknowledged);
  const [first] = waiting;
  if (first === undefined) {
    return (
      <section className="now now--calm" aria-label="Jetzt">
        <p className="now__calm">Alles im Fluss. Nichts wartet aufs Quittieren.</p>
      </section>
    );
  }
  const what = [first.order_number, ORDER_TYPE_LABEL[first.order_type]];
  if (first.delivery_address !== null) what.push(formatListAddress(first.delivery_address));
  const more = waiting.length - 1;
  return (
    <section className="now now--ack" aria-label="Jetzt">
      <p className="now__time">{formatClock(first.received_at, timezone)}</p>
      <div className="now__what">
        <p className="now__label">Neue KI-Bestellung</p>
        <b>{what.join(' · ')}</b>
      </div>
      <div className="now__actions">
        <ComingSoon label="Quittieren" className="btn--big btn--attention" />
        <button
          type="button"
          className="btn btn--big"
          aria-haspopup="dialog"
          onClick={(event) => onOpen(first.id, first.order_number, event.currentTarget)}
        >
          Ansehen
          <span className="visually-hidden">, Bestellung {first.order_number}</span>
        </button>
      </div>
      {more > 0 ? <p className="now__more">+ {more} weitere zu quittieren</p> : null}
    </section>
  );
}
