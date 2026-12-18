import type { MouseEvent, ReactNode } from 'react';
import { describedByOf, useWriteLockReasonId } from '../operator/write-lock';
import { useBlockedNotice } from './blocked-notice';

// Für Knöpfe auf der Seite selbst: Dort zählt jeder Tipp; der Tipp-Schutz gilt nur in Blättern.
export const EVERY_TAP = () => true;

// Knopf des Inhaberbereichs. Gesperrt bleibt er antippbar und nennt den Grund, statt stumm zu schweigen; `counts`
// ist der Tipp-Schutz eines Blatts (auf der Seite selbst zählt jeder Tipp). Sperrt der Betreiber-Zugriff (ADR 0075), steht
// der Grund schon im Balken des Zugriffs bzw. im Kopf des Blatts; der Knopf verweist darauf, statt ihn im Namen zu
// wiederholen, und kündigt kein Blatt an, das dort nie aufgeht.
export function ActButton({
  label,
  why,
  kind,
  big = false,
  popup = false,
  icon,
  srLabel,
  describedBy,
  focusKey,
  busy = false,
  counts,
  onBlocked,
  onPress,
}: {
  readonly label: string;
  readonly why: string | null;
  readonly kind?: 'primary' | 'attention';
  readonly big?: boolean;
  readonly popup?: boolean;
  readonly icon?: ReactNode;
  readonly srLabel?: string;
  // Text, den ein Vorleser beim Fokus zusätzlich vorliest (ID eines Elements).
  readonly describedBy?: string;
  readonly focusKey: string;
  // Läuft die Handlung gerade, sagt der Knopf es auch Vorlesern (`aria-busy`).
  readonly busy?: boolean;
  readonly counts: (event: MouseEvent) => boolean;
  readonly onBlocked: (why: string) => void;
  readonly onPress: () => void;
}) {
  const notice = useBlockedNotice();
  const lockId = useWriteLockReasonId(why);
  return (
    <button
      type="button"
      className={['btn', kind === undefined ? '' : `btn--${kind}`, big ? 'btn--big' : '']
        .filter((c) => c !== '')
        .join(' ')}
      data-focus-key={focusKey}
      aria-haspopup={popup && lockId === undefined ? 'dialog' : undefined}
      aria-describedby={describedByOf(describedBy, lockId)}
      aria-disabled={why === null ? undefined : true}
      aria-busy={busy ? true : undefined}
      onClick={(event) => {
        if (!counts(event)) return;
        if (why !== null) {
          onBlocked(why);
          notice(why);
          return;
        }
        onPress();
      }}
    >
      {icon}
      {label}
      {srLabel === undefined ? null : <span className="visually-hidden">: {srLabel}</span>}
      {why === null || lockId !== undefined ? null : (
        <span className="visually-hidden">. Gesperrt. {why}</span>
      )}
    </button>
  );
}
