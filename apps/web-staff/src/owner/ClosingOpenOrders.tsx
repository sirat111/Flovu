import { useId, type MouseEvent } from 'react';
import type { ClosingOpenOrder } from '@fluvo/schemas';
import { BlockedLine, useBlockedReasonId } from '../operator/write-lock';
import { ORDER_TYPE_LABEL, formatClock } from '../orders/format';

// Die offenen Bestellungen der Seite Tagesabschluss, jede mit „Beenden“. `data-end-order` markiert den Knopf für den
// Fokus nach dem nächsten Laden.

export function ClosingOpenOrders({
  orders,
  truncated,
  markedIds,
  timezone,
  why,
  onEndTap,
}: {
  readonly orders: readonly ClosingOpenOrder[];
  readonly truncated: boolean;
  // Unvollständig gespeichert: in der Zeile gekennzeichnet.
  readonly markedIds: ReadonlySet<string>;
  readonly timezone: string;
  readonly why: string | null;
  readonly onEndTap: (order: ClosingOpenOrder, event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const titleId = useId();
  const whyId = useId();
  const blockedBy = useBlockedReasonId(why, whyId);
  return (
    <section className="panel" aria-labelledby={titleId}>
      <h2 id={titleId}>Noch offen</h2>
      {truncated ? (
        <p className="panel__hint">Es sind mehr offen, als hier stehen. Erst diese beenden.</p>
      ) : null}
      <BlockedLine why={why} id={whyId} />
      <ul className="open">
        {orders.map((order) => (
          <li key={order.id}>
            <span className="open__no">{order.order_number}</span>
            <span className="open__who">
              <b>{order.contact_name ?? 'Gast ohne Namen'}</b>
              <span>
                {`${ORDER_TYPE_LABEL[order.order_type]} · ${formatClock(order.received_at, timezone)}`}
                {markedIds.has(order.id) ? (
                  <>
                    {' · '}
                    <span className="open__mark">unvollständig gespeichert</span>
                  </>
                ) : null}
              </span>
            </span>
            <button
              type="button"
              className="btn btn--primary"
              data-end-order=""
              aria-haspopup="dialog"
              aria-disabled={why === null ? undefined : true}
              aria-describedby={blockedBy}
              onClick={(event) => onEndTap(order, event)}
            >
              Beenden
              <span className="visually-hidden">{`: Bestellung ${order.order_number}`}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
