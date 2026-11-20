import type { MouseEvent, ReactNode } from 'react';
import { MinusIcon, PlusIcon } from '../icons';
import { useBlockedNotice } from './blocked-notice';
import type { SheetControls } from './offer-sheet-controls';

// Mengenwahl im Blatt „Kombi“ nach dem Baustein `.qty`: minus · Zahl · plus. Der Wert steht im Namen der Gruppe
// („Anzahl 2“), dazu ein Fehler, der keinen eigenen Ort hat; ein gesperrter Knopf bleibt antippbar und sagt den Grund.

interface StepSide {
  readonly label: string;
  readonly why: string | null;
  readonly key: string;
  readonly onPress: () => void;
}

function Step({
  side,
  icon,
  counts,
  onBlocked,
}: {
  readonly side: StepSide;
  readonly icon: ReactNode;
  readonly counts: (event: MouseEvent) => boolean;
  readonly onBlocked: (why: string) => void;
}) {
  const { why } = side;
  const notice = useBlockedNotice();
  return (
    <button
      type="button"
      className="btn"
      data-focus-key={side.key}
      aria-disabled={why === null ? undefined : true}
      onClick={(event) => {
        if (!counts(event)) return;
        if (why === null) {
          side.onPress();
          return;
        }
        onBlocked(why);
        notice(why);
      }}
    >
      {icon}
      <span className="visually-hidden">
        {side.label}
        {why === null ? '' : `. Gesperrt. ${why}`}
      </span>
    </button>
  );
}

export function Stepper({
  id,
  label,
  value,
  errorId,
  less,
  more,
  c,
}: {
  readonly id: string;
  readonly label: string;
  readonly value: number;
  readonly errorId: string | null;
  readonly less: StepSide;
  readonly more: StepSide;
  readonly c: SheetControls;
}) {
  return (
    <div className="kpart__row">
      <span className="kpart__label" id={id}>
        {label}
      </span>
      <div
        className="qty"
        role="group"
        aria-labelledby={[id, `${id}-n`, ...(errorId === null ? [] : [errorId])].join(' ')}
      >
        <Step side={less} icon={<MinusIcon />} counts={c.counts} onBlocked={c.say} />
        <span className="qty__n" id={`${id}-n`}>
          {value}
        </span>
        <Step side={more} icon={<PlusIcon />} counts={c.counts} onBlocked={c.say} />
      </div>
    </div>
  );
}
