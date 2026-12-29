import { useCallback, useEffect, useRef } from 'react';
import type { OpenOrderListItem } from '@fluvo/schemas';
import { CalendarIcon, ChevronIcon, PrinterIcon } from '../icons';
import {
  ADVANCE_ACTION,
  UNLOCKED,
  blockedReasonIdOf,
  sheetPopupOf,
  type CommandLock,
  type OrderTarget,
} from './end-actions';
import type { AcknowledgeHandler, AdvanceHandler, OpenOrderHandler } from './OrderColumns';
import { callMarksOf } from './call-marks';
import { ORDER_TYPE_LABEL, formatClock, formatListAddress } from './format';
import { needsAcknowledgement } from './needs-ack';
import { useRingingNow } from '../live/SheetLiveNote';
import { dueSoonText, timeMarksOf, type OrderClock } from './order-clock';

// Jetzt-Leiste (Prototyp annahme-uebersicht, `nowBar()`): genau die dringendste Bestellung, in der Reihenfolge
// des Servers. Zuerst, was aufs Quittieren wartet (groß die Eingangszeit: Eine KI nennt noch keine Zeit), dann, was
// über der Zeit ist, dann eine Vorbestellung im Fenster vor der Wunschzeit. Groß steht dort „bis HH:MM“ vom Server;
// bei einer sofortigen Bestellung führt ein Tipp zur Zeitwahl, bei einer Vorbestellung ist die Zeit die Wunschzeit
// (FA-05-T19). Daneben nur Nummer, Art und Adresszeile, kein Name und kein Preis. Kam der Bon
// ohne Quittieren schon von selbst (FA-06 2a), sagt die Leiste das; die Restzeit bis dahin zeigt sie nicht.
// „Quittieren" ist ein Tipp ohne Rückfrage: es setzt nur ein Merkmal (ADR 0010).

export interface NowBarProps {
  readonly orders: readonly OpenOrderListItem[];
  readonly timezone: string;
  readonly onOpen: OpenOrderHandler;
  readonly onAcknowledge: AcknowledgeHandler;
  // Ohne Angabe laeuft kein Befehl.
  readonly lock?: CommandLock;
  // Uhr des Servers und heutiger Geschaeftstag; ohne sie misst die Leiste keine Zeit.
  readonly clock?: OrderClock | undefined;
  readonly businessDay?: string;
  readonly onAdvance?: AdvanceHandler;
  // Zeit umstellen; ohne Angabe gibt es den Weg nicht.
  readonly onTime?: ((target: OrderTarget, trigger: HTMLElement) => void) | undefined;
  // Es klingelt gerade hörbar (Live-Meldung, ADR 0076): „Quittieren“ leuchtet. Ohne Angabe gilt der Stand der Hülle.
  readonly ringing?: boolean;
  // Der Liste kann eine neue Bestellung fehlen: Die Leiste behauptet dann nicht, nichts warte aufs Quittieren.
  readonly listOutdated?: boolean;
}

export function NowBar({
  orders,
  timezone,
  onOpen,
  onAcknowledge,
  lock = UNLOCKED,
  clock,
  businessDay = '',
  onAdvance,
  onTime,
  ringing: ringingGiven,
  listOutdated = false,
}: NowBarProps) {
  const ringingNow = useRingingNow();
  const ringing = ringingGiven ?? ringingNow;
  const ref = useStickyHeight();
  if (orders.length === 0) return null;
  const waiting = orders.filter(needsAcknowledgement);
  const [first] = waiting;
  if (first === undefined) {
    const marked = orders.map((order) => ({
      order,
      marks: timeMarksOf(order, clock, businessDay),
    }));
    const soon = marked.filter(({ marks }) => marks.soonMinutes !== null);
    const picked = marked.find(({ marks }) => marks.overdueMinutes > 0) ?? soon[0];
    if (picked === undefined) {
      return (
        <section ref={ref} className="now now--calm" aria-label="Jetzt">
          <p className="now__calm">
            {listOutdated
              ? 'Liste nicht aktuell. Hier kann eine neue Bestellung fehlen.'
              : 'Alles im Fluss. Nichts ist überfällig, nichts wartet aufs Quittieren.'}
          </p>
        </section>
      );
    }
    const { order, marks } = picked;
    const late = marks.overdueMinutes > 0;
    const others = soon.filter((entry) => entry.order.id !== order.id);
    const target: OrderTarget = {
      id: order.id,
      orderNumber: order.order_number,
      orderType: order.order_type,
    };
    const what = [order.order_number, ORDER_TYPE_LABEL[order.order_type]];
    if (order.delivery_address !== null) what.push(formatListAddress(order.delivery_address));
    const timeWord = order.order_type === 'delivery' ? 'Lieferzeit' : 'Abholzeit';
    const due = order.due_at === null ? '' : formatClock(order.due_at, timezone);
    const action = ADVANCE_ACTION[order.order_type];
    return (
      <section ref={ref} className={late ? 'now now--late' : 'now now--pre'} aria-label="Jetzt">
        {order.is_preorder || onTime === undefined ? (
          <div className="now__time now__fixed">
            <span className="now__until">bis</span> {due}
          </div>
        ) : (
          <div className="now__time now__pick">
            <button
              type="button"
              className="now__clock"
              aria-haspopup={sheetPopupOf(lock)}
              aria-disabled={lock.locked || undefined}
              aria-describedby={blockedReasonIdOf(lock)}
              onClick={(event) => onTime(target, event.currentTarget)}
            >
              <span>
                <span className="now__until">bis</span> {due}
              </span>
              <ChevronIcon className="icon now__chev" />
              <span className="visually-hidden">, {timeWord} ändern</span>
            </button>
          </div>
        )}
        <div className="now__what">
          <p className="now__label">
            {late ? (
              `${marks.overdueMinutes} Min über der Zeit`
            ) : (
              <>
                <CalendarIcon /> Vorbestellung · {dueSoonText(marks.soonMinutes ?? 0)}
              </>
            )}
          </p>
          <b>{what.join(' · ')}</b>
        </div>
        <div className="now__actions">
          {onAdvance === undefined ? null : (
            <button
              type="button"
              className="btn btn--big btn--primary"
              aria-haspopup={sheetPopupOf(lock)}
              aria-disabled={lock.locked || undefined}
              aria-describedby={blockedReasonIdOf(lock)}
              onClick={(event) => onAdvance(target, event.currentTarget)}
            >
              {action.label}
              <span className="visually-hidden">, Bestellung {order.order_number}</span>
            </button>
          )}
          <button
            type="button"
            className="btn btn--big"
            aria-haspopup="dialog"
            onClick={(event) => onOpen(order.id, order.order_number, event.currentTarget)}
          >
            Ansehen
            <span className="visually-hidden">, Bestellung {order.order_number}</span>
          </button>
        </div>
        {others.length > 0 ? (
          <p className="now__more">
            +{' '}
            {others.length === 1
              ? `Vorbestellung ${others[0]?.order.order_number ?? ''}`
              : `${others.length} Vorbestellungen`}{' '}
            bald fällig, siehe „Heute fällig“.
          </p>
        ) : null}
      </section>
    );
  }
  const what = [first.order_number, ORDER_TYPE_LABEL[first.order_type]];
  if (first.delivery_address !== null) what.push(formatListAddress(first.delivery_address));
  const more = waiting.length - 1;
  return (
    <section ref={ref} className="now now--ack" aria-label="Jetzt">
      <p className="now__time">
        <span className="visually-hidden">Eingang </span>
        <span>{formatClock(first.received_at, timezone)}</span>
      </p>
      <div className="now__what">
        <AcknowledgeLabel order={first} />
        <b>{what.join(' · ')}</b>
      </div>
      <div className="now__actions">
        <AcknowledgeButton
          order={first}
          lock={lock}
          onAcknowledge={onAcknowledge}
          ringing={ringing}
        />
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

function AcknowledgeLabel({ order }: { readonly order: OpenOrderListItem }) {
  // Quittiert wird oft gleich hier, ohne Blick in die Zeile: Was dort steht, steht deshalb auch hier.
  const label = (what: string) => [what, ...callMarksOf(order)].join(' · ');
  if (order.printed_unacknowledged !== true)
    return <p className="now__label">{label('Neue KI-Bestellung')}</p>;
  return (
    <p className="now__label">
      <PrinterIcon /> {label('Unquittiert gedruckt')}
    </p>
  );
}

function AcknowledgeButton({
  order,
  lock,
  onAcknowledge,
  ringing,
}: {
  readonly order: OpenOrderListItem;
  readonly lock: CommandLock;
  readonly onAcknowledge: AcknowledgeHandler;
  readonly ringing: boolean;
}) {
  const busy = lock.acknowledgingId === order.id;
  // Nur, was gerade klingelt: Nach dem Notdruck ist es still, und ein gesperrter Knopf soll nicht locken.
  const lit = ringing && order.printed_unacknowledged !== true && !busy && !lock.locked;
  const label = order.printed_unacknowledged === true ? 'Nachträglich quittieren' : 'Quittieren';
  return (
    <button
      type="button"
      className={lit ? 'btn btn--big btn--attention btn--ringing' : 'btn btn--big btn--attention'}
      data-tap-moves=""
      aria-busy={busy || undefined}
      aria-disabled={lock.locked || undefined}
      aria-describedby={blockedReasonIdOf(lock)}
      onClick={() => onAcknowledge(order.id, order.order_number)}
    >
      {busy ? 'Quittieren läuft…' : label}
      <span className="visually-hidden">, Bestellung {order.order_number}</span>
    </button>
  );
}

// Die Leiste klebt oben und ist je nach Breite unterschiedlich hoch. Ihre Höhe geht als `--now-height` an die Seite:
// `styles.css` entscheidet damit, ob sie überhaupt klebt, und lässt einen per Tastatur fokussierten Knopf nie unter ihr
// (WCAG 2.4.11).
function useStickyHeight() {
  const observerRef = useRef<ResizeObserver | null>(null);
  useEffect(
    () => () => {
      observerRef.current?.disconnect();
      document.documentElement.style.removeProperty('--now-height');
    },
    [],
  );
  return useCallback((node: HTMLElement | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    const root = document.documentElement;
    if (node === null) {
      root.style.removeProperty('--now-height');
      return;
    }
    const update = () => root.style.setProperty('--now-height', `${node.offsetHeight}px`);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    observerRef.current = new ResizeObserver(update);
    observerRef.current.observe(node);
  }, []);
}
