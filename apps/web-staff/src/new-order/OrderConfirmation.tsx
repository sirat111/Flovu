import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { Cents, OrderDetail } from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';
import { CalendarIcon, NoteIcon, PlusIcon } from '../icons';
import { NO_ADDRESS_TEXT, formatCents, formatClock, formatStreetLine } from '../orders/format';
import { minutesLabel } from './delivery-format';
import type { CreatedOrder } from './order-draft';
import { requestedDayName, todayIn } from './time-text';

// Bestätigung nach dem Anlegen (Prototyp annahme-bestellung, Baustein `.done`). Die Antwort auf das
// Anlegen trägt keine Summe; deshalb liest die Bestätigung die Bestellung (`GET /api/orders/:id`) und
// nennt deren Summe — nie die der Vorschau (Regel 5). Davor steht, was die Annahme dem Anrufer zur
// Kontrolle wiederholt (Prototyp `doneView`), ebenso nur aus der gelesenen Bestellung. Weicht sie von der Vorschau beim Absenden ab, steht
// das sichtbar da, damit niemand dem Anrufer den alten Betrag bestätigt. Führt der Server einen von Hand
// gesetzten Gesamtpreis, steht die berechnete Summe aus seiner Antwort daneben (ADR 0048 §7). Solange gelesen wird oder wenn
// das Lesen scheitert, steht kein Betrag da; bei einem Fehler gibt es „Erneut laden“. Findet der Server
// die eben angelegte Bestellung nicht, ist das ein Widerspruch und steht deutlich da. Eine Status-Region
// steht ab dem ersten Zeichnen im Baum und sagt jeden Wechsel an — nie mit Betrag. Ohne Drucker sagt
// sie das. Wurde die Eingabe während einer Störung abgeschickt (ADR 0013), steht da, dass ein schon
// geschriebener Papierzettel nicht zusätzlich weitergegeben wird; der Satz hängt per aria-describedby an
// der Überschrift, die den Fokus bekommt. „Nächste Bestellung“ und „Zur
// Übersicht“ schließen die Eingabe. Fokus beim Erscheinen auf der
// Überschrift, wenn die Bestellung eben hier angelegt wurde (`focusHeading`); beim Umschalten auf eine
// angelegte Eingabe bleibt er am Umschalter.

const PRINT_NOT_SET_UP_TEXT =
  'Bon-Druck ist noch nicht eingerichtet — Bestellung steht in der Übersicht.';

export const CREATED_DURING_OUTAGE_TEXT =
  'Während der Störung angelegt — Papierzettel nicht zusätzlich weitergeben.';

type TotalState =
  | { readonly kind: 'loading' }
  | {
      readonly kind: 'ready';
      readonly readBack: string;
      readonly totalCents: Cents;
      readonly computedCents: Cents | null;
      readonly timeTail: string;
      // Vorbestellung: fällig am …; `null` bei einer sofortigen Bestellung.
      readonly requestedAt: string | null;
    }
  | { readonly kind: 'failed' }
  | { readonly kind: 'missing' };

// Was vor der Summe steht, je Bestellart wie im Prototyp. Personendaten: nur sichtbar, nie in der
// Status-Region.
function readBackOf(order: OrderDetail): string {
  const name = order.customer?.contact_name ?? null;
  switch (order.order_type) {
    case 'delivery': {
      const address = order.customer?.address ?? null;
      const streetLine = address === null ? '' : formatStreetLine(address);
      return streetLine === '' ? NO_ADDRESS_TEXT : streetLine;
    }
    case 'pickup':
      return name ?? 'ohne Name';
    case 'takeaway':
      return `Aufruf über Nummer ${order.order_number}${name === null ? '' : ` (${name})`}`;
    default: {
      const unknown: never = order.order_type;
      return unknown;
    }
  }
}

// Wie der Prototyp: die zugesagte Dauer steht nach der Summe, je Bestellart in eigenen Worten.
function timeTailOf(order: OrderDetail): string {
  if (order.confirmed_minutes === null) return '';
  const minutes = minutesLabel(order.confirmed_minutes);
  switch (order.order_type) {
    case 'delivery':
      return ` · ${minutes}`;
    case 'pickup':
      return ` · Abholung in ${minutes}`;
    case 'takeaway':
      return ` · fertig in ${minutes}`;
    default: {
      const unknown: never = order.order_type;
      return unknown;
    }
  }
}

function announcementOf(total: TotalState, deviates: boolean): string {
  switch (total.kind) {
    case 'loading':
      return '';
    case 'ready': {
      const manual = total.computedCents !== null;
      if (deviates) {
        return manual
          ? 'Summe weicht von der Vorschau ab, Gesamtpreis von Hand.'
          : 'Summe weicht von der Vorschau ab.';
      }
      return manual ? 'Summe steht da, Gesamtpreis von Hand.' : 'Summe steht da.';
    }
    case 'failed':
      return 'Summe gerade nicht abrufbar.';
    case 'missing':
      return 'Bestellung beim Lesen nicht zu finden.';
  }
}

export function OrderConfirmation({
  api,
  order,
  previewTotalCents,
  focusHeading,
  createdDuringOutage = false,
  timezone,
  nowMs,
  onSessionExpired,
  onNewOrder,
  onShowOverview,
}: {
  readonly api: NewOrderApi;
  readonly order: CreatedOrder;
  readonly focusHeading: boolean;
  // Summe der Vorschau beim Absenden; `null`, wenn keine angenommene dastand.
  readonly previewTotalCents: Cents | null;
  // Während einer Störung abgeschickt (die App merkt es sich je Eingabe).
  readonly createdDuringOutage?: boolean;
  // Zeitzone des Restaurants und Uhr: Sie benennen den Tag einer Vorbestellung. Ohne sie steht er nicht da.
  readonly timezone?: string;
  readonly nowMs?: number;
  readonly onSessionExpired: () => void;
  readonly onNewOrder: () => void;
  readonly onShowOverview: () => void;
}) {
  const titleId = useId();
  const outageId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [total, setTotal] = useState<TotalState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const onExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);

  const [focusOnMount] = useState(focusHeading);
  useEffect(() => {
    if (focusOnMount) headingRef.current?.focus();
  }, [focusOnMount]);

  useEffect(() => {
    let current = true;
    void (async () => {
      let next: TotalState;
      try {
        const result = await api.getOrderDetail(order.orderId);
        if (result.status === 'ok') {
          next = {
            kind: 'ready',
            readBack: readBackOf(result.order),
            totalCents: result.order.total_cents,
            computedCents: result.order.manual_total?.computed_total_cents ?? null,
            timeTail: timeTailOf(result.order),
            requestedAt: result.order.is_preorder ? result.order.due_at : null,
          };
        } else if (result.status === 'not_found') next = { kind: 'missing' };
        else {
          if (result.status === 'session_expired' && current) onExpiredRef.current();
          next = { kind: 'failed' };
        }
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, steht kein Betrag da.
        next = { kind: 'failed' };
      }
      if (current) setTotal(next);
    })();
    return () => {
      current = false;
    };
  }, [api, order.orderId, attempt]);

  const reload = useCallback(() => {
    setTotal({ kind: 'loading' });
    setAttempt((n) => n + 1);
    // Der Knopf verschwindet beim Laden; die Überschrift bleibt.
    headingRef.current?.focus();
  }, []);

  const deviates =
    total.kind === 'ready' && previewTotalCents !== null && total.totalCents !== previewTotalCents;

  return (
    <section className="done" aria-labelledby={titleId}>
      <h2
        id={titleId}
        ref={headingRef}
        tabIndex={-1}
        aria-describedby={createdDuringOutage ? outageId : undefined}
      >
        Bestellung {order.orderNumber} angelegt
      </h2>
      {total.kind === 'ready' &&
      total.requestedAt !== null &&
      timezone !== undefined &&
      nowMs !== undefined ? (
        <p className="done__when">
          <CalendarIcon />
          <span>
            <b>
              {requestedDayName(
                todayIn(Date.parse(total.requestedAt), timezone),
                todayIn(nowMs, timezone),
              )}
              {` · ${formatClock(total.requestedAt, timezone)}`}
            </b>
            <span>Vorbestellung</span>
          </span>
        </p>
      ) : null}
      <p>{PRINT_NOT_SET_UP_TEXT}</p>
      {createdDuringOutage ? (
        <div className="note note--warning">
          <NoteIcon />
          <div>
            <span id={outageId}>{CREATED_DURING_OUTAGE_TEXT}</span>
          </div>
        </div>
      ) : null}
      {total.kind === 'ready' ? (
        <>
          <p>
            {total.readBack} · Summe <b>{formatCents(total.totalCents)}</b>
            {total.timeTail}
          </p>
          {total.computedCents !== null ? (
            <p>Gesamtpreis von Hand · berechnet {formatCents(total.computedCents)}</p>
          ) : null}
        </>
      ) : total.kind === 'loading' ? (
        <p>Summe wird geladen …</p>
      ) : total.kind === 'failed' ? (
        <div className="note note--warning">
          <NoteIcon />
          <div>
            <b>Summe gerade nicht abrufbar</b>
            <span>Die Bestellung ist angelegt; die Summe steht auch in der Übersicht.</span>
          </div>
          <div className="note__acts">
            <button type="button" className="btn" onClick={reload}>
              Erneut laden
            </button>
          </div>
        </div>
      ) : (
        <div className="note note--error">
          <NoteIcon />
          <div>
            <b>Bestellung {order.orderNumber} ist beim Lesen nicht zu finden</b>
            <span>
              Der Server hat sie eben angelegt, findet sie jetzt aber nicht. In der Übersicht
              prüfen, ob sie dasteht; sonst auf Papier aufnehmen.
            </span>
          </div>
        </div>
      )}
      {deviates && previewTotalCents !== null ? (
        <div className="note note--warning">
          <NoteIcon />
          <div>
            <b>Summe weicht von der Vorschau ab</b>
            <span>
              Vorschau war {formatCents(previewTotalCents)}. Maßgeblich ist die Summe oben.
            </span>
          </div>
        </div>
      ) : null}
      <p role="status" aria-atomic="true" className="visually-hidden">
        {announcementOf(total, deviates)}
      </p>
      <div className="done__acts">
        <button type="button" className="btn btn--primary btn--big" onClick={onNewOrder}>
          <PlusIcon />
          Nächste Bestellung
        </button>
        <button type="button" className="btn btn--big" onClick={onShowOverview}>
          Zur Übersicht
        </button>
      </div>
    </section>
  );
}
