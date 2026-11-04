import { useCallback, useEffect, useRef } from 'react';
import type { OpenOrderListItem } from '@fluvo/schemas';
import { COMMANDS_BLOCKED_ID } from '../connectivity/outage-notice';
import { UNLOCKED, type CommandLock } from './end-actions';
import type { AcknowledgeHandler, OpenOrderHandler } from './OrderColumns';
import { ORDER_TYPE_LABEL, formatClock, formatListAddress } from './format';
import { needsAcknowledgement } from './needs-ack';

// Jetzt-Leiste (Prototyp annahme-uebersicht, `nowBar()`): die erste unquittierte Bestellung in der
// Reihenfolge des Servers — die App sortiert und urteilt nicht selbst. Groß steht die Eingangszeit
// (eine zugesagte Zeit gibt es noch nicht); daneben nur Nummer, Art und Adresszeile, kein Name und
// kein Preis. Ohne Druck gibt es keine Restzeit bis zum Selbstdruck, deshalb kein Balken.
// „Quittieren" ist ein Tipp ohne Rückfrage: es setzt nur ein Merkmal (ADR 0010).

export interface NowBarProps {
  readonly orders: readonly OpenOrderListItem[];
  readonly timezone: string;
  readonly onOpen: OpenOrderHandler;
  readonly onAcknowledge: AcknowledgeHandler;
  // Ohne Angabe laeuft kein Befehl.
  readonly lock?: CommandLock;
}

export function NowBar({ orders, timezone, onOpen, onAcknowledge, lock = UNLOCKED }: NowBarProps) {
  const ref = useStickyHeight();
  if (orders.length === 0) return null;
  const waiting = orders.filter(needsAcknowledgement);
  const [first] = waiting;
  if (first === undefined) {
    return (
      <section ref={ref} className="now now--calm" aria-label="Jetzt">
        <p className="now__calm">Alles im Fluss. Nichts wartet aufs Quittieren.</p>
      </section>
    );
  }
  const what = [first.order_number, ORDER_TYPE_LABEL[first.order_type]];
  if (first.delivery_address !== null) what.push(formatListAddress(first.delivery_address));
  const more = waiting.length - 1;
  const busy = lock.acknowledgingId === first.id;
  return (
    <section ref={ref} className="now now--ack" aria-label="Jetzt">
      <p className="now__time">
        <span className="visually-hidden">Eingang </span>
        <span>{formatClock(first.received_at, timezone)}</span>
      </p>
      <div className="now__what">
        <p className="now__label">Neue KI-Bestellung</p>
        <b>{what.join(' · ')}</b>
      </div>
      <div className="now__actions">
        <button
          type="button"
          className="btn btn--big btn--attention"
          aria-busy={busy || undefined}
          aria-disabled={lock.locked || undefined}
          aria-describedby={lock.blockedReason === undefined ? undefined : COMMANDS_BLOCKED_ID}
          onClick={() => onAcknowledge(first.id, first.order_number)}
        >
          {busy ? 'Quittieren läuft…' : 'Quittieren'}
          <span className="visually-hidden">, Bestellung {first.order_number}</span>
        </button>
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

// Die Leiste klebt oben und ist je nach Breite unterschiedlich hoch. Ihre Hoehe geht als
// `--now-height` an die Seite, damit `scroll-padding-top` einen per Tastatur fokussierten Knopf nie
// unter ihr laesst (WCAG 2.4.11).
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
