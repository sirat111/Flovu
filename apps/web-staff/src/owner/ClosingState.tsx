import { useId, type MouseEvent, type RefObject } from 'react';
import type { ClosingClosed } from '@fluvo/schemas';
import { AlertIcon, TickIcon } from '../icons';
import { BlockedLine, useBlockedReasonId } from '../operator/write-lock';
import { formatClock } from '../orders/format';
import { openWord } from './closing-notices';

// Die eine große Sache der Seite Tagesabschluss: der Stand des Tages mit seiner einen Handlung. Ein gesperrter Knopf
// bleibt antippbar und nennt seinen Grund.

export function ClosedDayState({
  closed,
  isToday,
  dayLabel,
  timezone,
  why,
  headingRef,
  onReopenTap,
}: {
  readonly closed: ClosingClosed;
  // Öffnen lässt sich nur der laufende Geschäftstag (ADR 0082).
  readonly isToday: boolean;
  readonly dayLabel: string;
  readonly timezone: string;
  readonly why: string | null;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly onReopenTap: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const titleId = useId();
  const whyId = useId();
  const blockedBy = useBlockedReasonId(why, whyId);
  const by = closed.closed_by_name === null ? '' : ` von ${closed.closed_by_name}`;
  return (
    <section className="state state--closed" aria-labelledby={titleId}>
      <svg className="done__wave" viewBox="52 77 104 30" aria-hidden="true" focusable="false">
        <path d="M60 92 Q82 70 104 92 T148 92" fill="none" strokeWidth="6" strokeLinecap="round" />
        <circle cx="60" cy="92" r="6" />
        <circle cx="104" cy="92" r="6" />
        <circle cx="148" cy="92" r="6" />
      </svg>
      <h2 id={titleId} ref={headingRef} tabIndex={-1}>
        {`${dayLabel} ist abgeschlossen`}
      </h2>
      <p>
        {`Um ${formatClock(closed.closed_at, timezone)}${by}. Neue Bestellungen und Stornos sind für diesen Tag gesperrt.`}
      </p>
      {isToday ? (
        <>
          <BlockedLine why={why} id={whyId} />
          <button
            type="button"
            className="btn btn--big"
            aria-disabled={why === null ? undefined : true}
            aria-describedby={blockedBy}
            aria-haspopup="dialog"
            onClick={onReopenTap}
          >
            Tag wieder öffnen
          </button>
        </>
      ) : null}
    </section>
  );
}

export function OpenDayState({
  openCount,
  dayLabel,
  why,
  headingRef,
  closeButtonRef,
  onCloseTap,
}: {
  readonly openCount: number;
  readonly dayLabel: string;
  readonly why: string | null;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly closeButtonRef: RefObject<HTMLButtonElement | null>;
  readonly onCloseTap: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const titleId = useId();
  const whyId = useId();
  const blockedBy = useBlockedReasonId(why, whyId);
  return (
    <section className={openCount > 0 ? 'state' : 'state state--ready'} aria-labelledby={titleId}>
      <h2 id={titleId} ref={headingRef} tabIndex={-1}>
        {openCount > 0 ? <AlertIcon /> : <TickIcon />}
        {openCount > 0 ? openWord(openCount) : 'Alles beendet'}
      </h2>
      <BlockedLine why={why} id={whyId} />
      <button
        ref={closeButtonRef}
        type="button"
        className="btn btn--primary btn--big"
        aria-disabled={why === null ? undefined : true}
        aria-describedby={blockedBy}
        aria-haspopup="dialog"
        onClick={onCloseTap}
      >
        <TickIcon />
        {`${dayLabel} abschließen`}
      </button>
    </section>
  );
}
