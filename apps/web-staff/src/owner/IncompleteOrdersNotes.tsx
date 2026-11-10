import type { ReactNode } from 'react';
import type { OwnerIncompleteOrder, OwnerIncompleteOrders } from '@fluvo/schemas';
import { NoteIcon } from '../icons';
import { withoutReload } from '../link-click';
import { formatBusinessDay } from '../orders/format';
import { pathForOwnerClosing } from '../view-url';
import {
  INCOMPLETE_TRUNCATED,
  INCOMPLETE_UNCHECKED,
  INCOMPLETE_UNCHECKED_CLOSING,
  INCOMPLETE_UNCHECKED_OVERVIEW,
  endedTitle,
  incompleteTitle,
  overviewDetail,
} from './incomplete-text';

// Hinweise „Bestellung N ist unvollständig gespeichert“ (ADR 0041, Ergänzung 2026-11-10). Die Annahme nennt keine
// Nummern; der Inhaber sieht sie hier und beendet sie im Tagesabschluss. Alle Hinweise stehen in einer gemeinsamen
// Live-Region wie im Prototyp.

export function IncompleteNote({
  title,
  detail,
  tone = 'warning',
  action,
}: {
  readonly title: string;
  readonly detail?: string;
  readonly tone?: 'warning' | 'info';
  readonly action?: ReactNode;
}) {
  return (
    <div className={tone === 'warning' ? 'note note--warning' : 'note note--info'}>
      <NoteIcon />
      <div>
        <b>{title}</b>
        {detail === undefined ? null : <span>{detail}</span>}
      </div>
      {action === undefined ? null : <div className="note__acts">{action}</div>}
    </div>
  );
}

// Die gemeinsame Live-Region; ohne Hinweis nichts.
export function IncompleteNotesRegion({ children }: { readonly children: readonly ReactNode[] }) {
  const shown = children.filter((child) => child !== null && child !== false);
  return shown.length === 0 ? null : (
    <div className="notes" role="status">
      {shown}
    </div>
  );
}

// Weg zum Tagesabschluss eines Geschäftstags; `null` ist der laufende.
function ClosingLink({
  day,
  onShowDay,
}: {
  readonly day: string | null;
  readonly onShowDay: (day: string | null) => void;
}) {
  return (
    <a
      className="btn"
      href={pathForOwnerClosing(day)}
      onClick={withoutReload(() => onShowDay(day))}
    >
      {day === null ? 'Tagesabschluss ansehen' : `Tagesabschluss ${formatBusinessDay(day)} ansehen`}
    </a>
  );
}

// Was über allen Hinweisen zu den Bestellungen steht: gekürzt oder nicht vollständig prüfbar. In der Übersicht mit
// Weg zum Tagesabschluss (`onShowDay`), dort verweist der Hinweis auf die Liste darunter.
export function incompleteStatusNotes(
  incomplete: OwnerIncompleteOrders,
  onShowDay: ((day: string | null) => void) | null,
): ReactNode[] {
  const notes: ReactNode[] = [];
  if (incomplete.unchecked.length > 0) {
    notes.push(
      <IncompleteNote
        key="unchecked"
        title={INCOMPLETE_UNCHECKED}
        detail={onShowDay === null ? INCOMPLETE_UNCHECKED_CLOSING : INCOMPLETE_UNCHECKED_OVERVIEW}
        action={onShowDay === null ? undefined : <ClosingLink day={null} onShowDay={onShowDay} />}
      />,
    );
  }
  if (incomplete.truncated) {
    notes.push(<IncompleteNote key="truncated" title={INCOMPLETE_TRUNCATED} />);
  }
  return notes;
}

function byDay(orders: readonly OwnerIncompleteOrder[]): Map<string, OwnerIncompleteOrder[]> {
  const days = new Map<string, OwnerIncompleteOrder[]>();
  for (const order of orders) {
    const ofDay = days.get(order.business_date) ?? [];
    ofDay.push(order);
    days.set(order.business_date, ofDay);
  }
  return days;
}

// Übersicht: je Geschäftstag ein Hinweis mit den offenen Bestellungen dieses Tages und dem Weg zu seinem
// Tagesabschluss; einen künftigen Tag (Vorbestellung) gibt es dort noch nicht, deshalb ohne Weg. Schon beendete stehen
// ruhig je Tag als Anzahl darunter, damit „Inhaber verständigen“ aus der Annahme nicht ins Leere läuft.
export function IncompleteOrdersNotes({
  incomplete,
  today,
  onShowDay,
}: {
  readonly incomplete: OwnerIncompleteOrders;
  readonly today: string;
  readonly onShowDay: (day: string | null) => void;
}) {
  const target = (day: string) => (day === today ? null : day);
  const openNotes = [...byDay(incomplete.orders.filter((order) => order.open))].map(
    ([day, orders]) => (
      <IncompleteNote
        key={`open-${day}`}
        title={incompleteTitle(orders.map((order) => order.order_number))}
        detail={overviewDetail(day, today, orders.length === 1)}
        action={day > today ? undefined : <ClosingLink day={target(day)} onShowDay={onShowDay} />}
      />
    ),
  );
  const endedNotes = [...byDay(incomplete.orders.filter((order) => !order.open))].map(
    ([day, orders]) => (
      <IncompleteNote
        key={`ended-${day}`}
        tone="info"
        title={endedTitle(orders.length, day, today)}
        action={<ClosingLink day={target(day)} onShowDay={onShowDay} />}
      />
    ),
  );
  return (
    <IncompleteNotesRegion>
      {[...incompleteStatusNotes(incomplete, onShowDay), ...openNotes, ...endedNotes]}
    </IncompleteNotesRegion>
  );
}
