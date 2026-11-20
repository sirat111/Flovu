import type { MouseEvent, ReactNode } from 'react';
import { useBlockedNotice } from './blocked-notice';

// Für Knöpfe auf der Seite selbst: Dort zählt jeder Tipp; der Tipp-Schutz gilt nur in Blättern.
export const EVERY_TAP = () => true;

// Knopf des Inhaberbereichs. Gesperrt bleibt er antippbar und nennt den Grund, statt stumm zu schweigen; `counts`
// ist der Tipp-Schutz eines Blatts (auf der Seite selbst zählt jeder Tipp).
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
  return (
    <button
      type="button"
      className={['btn', kind === undefined ? '' : `btn--${kind}`, big ? 'btn--big' : '']
        .filter((c) => c !== '')
        .join(' ')}
      data-focus-key={focusKey}
      aria-haspopup={popup ? 'dialog' : undefined}
      aria-describedby={describedBy}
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
      {why === null ? null : <span className="visually-hidden">. Gesperrt. {why}</span>}
    </button>
  );
}
