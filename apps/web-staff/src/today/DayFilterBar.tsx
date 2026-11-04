import type { ComponentType, ReactNode } from 'react';
import type { OrderType } from '@fluvo/schemas';
import {
  AlertIcon,
  CancelledIcon,
  ClockIcon,
  DoneIcon,
  ListIcon,
  OrderTypeIcon,
  TickIcon,
} from '../icons';
import { ORDER_TYPE_LABEL } from '../orders/format';
import { countWords } from './count-words';
import type { DayFilters, StatusFilter, TypeFilter } from './day-filters';

// Werkzeuge der Seite „Heute“ (Prototyp annahme-heute): Anzahlen als Filter-Knöpfe und darunter die
// Bestellart. `aria-pressed` sagt, welcher Knopf gewählt ist; sichtbar zeigt es ein Häkchen, fette Schrift
// und ein Rahmen — nie nur die Farbe. Das Häkchen nimmt den Platz des Symbols ein, damit die Knöpfe beim
// Wählen nicht springen; das Wort steht immer daneben. Bei den Stand-Filtern steht die Anzahl sichtbar als Zahl und für
// Vorleser im Namen („1 Bestellung“): dort steht der ganze Name in einem verborgenen Text, die sichtbare
// Beschriftung ist für Vorleser ausgeblendet. So kommt ihr Name aus dem Inhalt (kein `aria-label`, das
// von der sichtbaren Beschriftung abwiche) und beginnt mit ihr. Die Bestellart braucht das nicht; nur
// ihr „Alle“ trägt ein `aria-label`, das mit dem sichtbaren Wort beginnt.

// `Record` über die Filter-Union, die Reihenfolge daneben; `satisfies` prüft, dass sie nur gültige
// Schlüssel enthält.
const STATUS_FILTER_LABEL: Readonly<Record<StatusFilter, string>> = {
  all: 'Alle',
  open: 'Offen',
  done: 'Erledigt',
  cancelled: 'Storniert',
  unpaid: 'Nicht abgeholt oder zugestellt',
};
const STATUS_FILTER_ORDER = [
  'all',
  'open',
  'done',
  'cancelled',
  'unpaid',
] as const satisfies readonly StatusFilter[];

const STATUS_FILTER_ICON: Readonly<Record<StatusFilter, ComponentType>> = {
  all: ListIcon,
  open: ClockIcon,
  done: DoneIcon,
  cancelled: CancelledIcon,
  unpaid: AlertIcon,
};

// Reihenfolge wie im Prototyp und bei „Neue Bestellung“.
const TYPE_ORDER = ['delivery', 'pickup', 'takeaway'] as const satisfies readonly OrderType[];

// Die gewählten Filter als Wörter, ohne „Alle“ — für die Tabellenüberschrift.
export function activeFilterLabels(filters: DayFilters): readonly string[] {
  const labels: string[] = [];
  if (filters.status !== 'all') labels.push(STATUS_FILTER_LABEL[filters.status]);
  if (filters.type !== 'all') labels.push(ORDER_TYPE_LABEL[filters.type]);
  return labels;
}

export function DayFilterBar({
  counts,
  status,
  type,
  onStatus,
  onType,
  search,
}: {
  readonly counts: Readonly<Record<StatusFilter, number>>;
  readonly status: StatusFilter;
  readonly type: TypeFilter;
  readonly onStatus: (status: StatusFilter) => void;
  readonly onType: (type: TypeFilter) => void;
  // Das Suchfeld steht wie im Prototyp zwischen den Anzahlen und der Bestellart.
  readonly search?: ReactNode;
}) {
  return (
    <div className="day__tools">
      <div className="chips day__filters" role="group" aria-label="Nach Stand filtern">
        {STATUS_FILTER_ORDER.map((key) => {
          const label = STATUS_FILTER_LABEL[key];
          const Icon = STATUS_FILTER_ICON[key];
          return (
            <button
              key={key}
              type="button"
              className="btn"
              aria-pressed={status === key}
              onClick={() => onStatus(key)}
            >
              {status === key ? <TickIcon /> : <Icon />}
              <span aria-hidden="true">{label}</span>
              <span className="count" aria-hidden="true">
                {counts[key]}
              </span>
              <span className="visually-hidden">{`${label}, ${countWords(counts[key])}`}</span>
            </button>
          );
        })}
      </div>
      <div className="day__find">
        {search}
        <div className="seg day__types" role="group" aria-label="Bestellart">
          <button
            type="button"
            className="btn"
            aria-pressed={type === 'all'}
            // Zwei Knöpfe „Alle“ auf der Seite: dieser nennt, was er meint, und beginnt mit dem
            // sichtbaren Wort.
            aria-label="Alle Bestellarten"
            onClick={() => onType('all')}
          >
            {type === 'all' ? <TickIcon /> : <ListIcon />}
            Alle
          </button>
          {TYPE_ORDER.map((key) => (
            <button
              key={key}
              type="button"
              className="btn"
              aria-pressed={type === key}
              onClick={() => onType(key)}
            >
              {type === key ? <TickIcon /> : <OrderTypeIcon type={key} />}
              {ORDER_TYPE_LABEL[key]}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
