import type { UnclosedEarlier } from '@fluvo/schemas';
import { CalendarIcon } from '../icons';
import { withoutReload } from '../link-click';
import { formatBusinessDay } from '../orders/format';
import { pathForOwnerClosing } from '../view-url';

// Hinweis „Vortag noch nicht abgeschlossen“ (FA-16-T33, Prototyp inhaber-uebersicht/-tagesabschluss): ein vergessener
// Abschluss sperrt nie den Betrieb, wird aber deutlich gezeigt und führt zum Tag. Bei mehreren Tagen zum ältesten,
// damit der Inhaber sie der Reihe nach abschließt.

export function UnclosedEarlierNote({
  unclosed,
  onShowDay,
}: {
  readonly unclosed: UnclosedEarlier;
  readonly onShowDay: (day: string) => void;
}) {
  const day = formatBusinessDay(unclosed.oldest);
  const one = unclosed.count === 1;
  return (
    <div className="note note--warning" role="status">
      <CalendarIcon />
      <div>
        <b>
          {one
            ? `${day} ist noch nicht abgeschlossen`
            : `${unclosed.count} Vortage sind noch nicht abgeschlossen`}
        </b>
        <span>
          {one ? '' : `Der älteste ist ${day}. `}Der Betrieb läuft normal weiter. Nichts schließt
          automatisch.
        </span>
      </div>
      <div className="note__acts">
        <a
          className="btn"
          href={pathForOwnerClosing(unclosed.oldest)}
          onClick={withoutReload(() => onShowDay(unclosed.oldest))}
        >
          {`${day} ansehen`}
        </a>
      </div>
    </div>
  );
}
