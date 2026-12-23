import { useId, type ReactNode } from 'react';
import type { OwnerIncompleteOrder, OwnerIncompleteOrders } from '@fluvo/schemas';
import { NoteIcon } from '../icons';
import { withoutReload } from '../link-click';
import {
  describedByOf,
  LockedHere,
  ReasonAtPlace,
  useBlockedReasonId,
  useWriteLock,
} from '../operator/write-lock';
import { formatBusinessDay } from '../orders/format';
import { pathForOwnerClosing } from '../view-url';
import { useBlockedNotice } from './blocked-notice';
import { reviewFocusKey, type IncompleteReview } from './use-incomplete-review';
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
  titleId,
  detail,
  detailId,
  tone = 'warning',
  action,
}: {
  readonly title: string;
  // Damit ein Knopf im Hinweis sagen kann, worauf er sich bezieht (`aria-describedby`).
  readonly titleId?: string;
  readonly detail?: string | undefined;
  readonly detailId?: string;
  readonly tone?: 'warning' | 'info';
  readonly action?: ReactNode;
}) {
  return (
    <div className={tone === 'warning' ? 'note note--warning' : 'note note--info'}>
      <NoteIcon />
      <div>
        <b id={titleId}>{title}</b>
        {detail === undefined ? null : <span id={detailId}>{detail}</span>}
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

// Schon beendete eines Geschäftstags: Mit „Gesehen“ erledigt der Inhaber den Hinweis für genau diese Bestellungen,
// bei sich und in der Annahme. Der Knopf nennt Vorlesern dazu den Hinweis, auf den er sich bezieht, und einen Fehler
// dieses Hinweises. Läuft seine Anfrage, bleibt er antippbar und sagt es (`aria-busy`); die Übersicht nimmt den
// zweiten Tipp nicht an. Schlüssel des Hinweises ist sein Geschäftstag. Im Betreiber-Zugriff (ADR 0075) ist er nur mit
// der Befugnis `orders` frei, sonst verweist er auf den Grund direkt darüber: „Gesehen“ ändert, was die Annahme anzeigt.
function EndedNote({
  orders,
  day,
  today,
  review,
  onShowDay,
}: {
  readonly orders: readonly OwnerIncompleteOrder[];
  readonly day: string;
  readonly today: string;
  readonly review: IncompleteReview;
  readonly onShowDay: (day: string | null) => void;
}) {
  const titleId = useId();
  const failedId = useId();
  const failed = review.failed?.key === day ? review.failed.text : undefined;
  const writeLock = useWriteLock('orders');
  const whyId = useId();
  const lockId = useBlockedReasonId(writeLock, whyId);
  const notice = useBlockedNotice();
  return (
    <IncompleteNote
      tone="info"
      title={endedTitle(orders.length, day, today)}
      titleId={titleId}
      detail={failed}
      detailId={failedId}
      action={
        <>
          <LockedHere why={writeLock} id={whyId}>
            <button
              type="button"
              className="btn"
              data-focus-key={reviewFocusKey(day)}
              aria-describedby={describedByOf(
                titleId,
                failed === undefined ? undefined : failedId,
                lockId,
              )}
              aria-disabled={writeLock === null ? undefined : true}
              aria-busy={review.busyKey === day ? true : undefined}
              onClick={() =>
                writeLock === null
                  ? review.review(
                      day,
                      orders.map((order) => order.id),
                    )
                  : notice(writeLock)
              }
            >
              Gesehen
            </button>
          </LockedHere>
          <ClosingLink day={day === today ? null : day} onShowDay={onShowDay} />
        </>
      }
    />
  );
}

// Übersicht: je Geschäftstag ein Hinweis mit den offenen Bestellungen dieses Tages und dem Weg zu seinem
// Tagesabschluss; einen künftigen Tag (Vorbestellung) gibt es dort noch nicht, deshalb ohne Weg. Schon beendete stehen
// ruhig je Tag als Anzahl darunter, damit „Inhaber verständigen“ aus der Annahme nicht ins Leere läuft; nur sie lassen
// sich als gesehen erledigen, offene werden im Tagesabschluss beendet.
export function IncompleteOrdersNotes({
  incomplete,
  today,
  review,
  onShowDay,
}: {
  readonly incomplete: OwnerIncompleteOrders;
  readonly today: string;
  readonly review: IncompleteReview;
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
  const endedDays = byDay(incomplete.orders.filter((order) => !order.open));
  // Ist der Hinweis, an dem es scheiterte, nach dem Neuladen verschwunden, steht der Fehler allgemein über allen.
  const strayFailure =
    review.failed !== null && !endedDays.has(review.failed.key) ? review.failed.text : null;
  // Auf der Übersicht kann nur „Gesehen“ gesperrt sein (Betreiber-Zugriff): Der Grund steht dort, nicht unter dem
  // Seitentitel.
  const endedNotes = [...endedDays].map(([day, orders]) => (
    <ReasonAtPlace key={`ended-${day}`}>
      <EndedNote orders={orders} day={day} today={today} review={review} onShowDay={onShowDay} />
    </ReasonAtPlace>
  ));
  return (
    <IncompleteNotesRegion>
      {[
        strayFailure === null ? null : <IncompleteNote key="review-failed" title={strayFailure} />,
        ...incompleteStatusNotes(incomplete, onShowDay),
        ...openNotes,
        ...endedNotes,
      ]}
    </IncompleteNotesRegion>
  );
}
