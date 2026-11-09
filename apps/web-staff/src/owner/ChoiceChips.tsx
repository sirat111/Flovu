import { useId, type ReactNode } from 'react';
import { TickIcon } from '../icons';

// Auswahl als Chips mit Überschrift (Baustein `.chips`): gewählt heißt `aria-pressed` und Häkchen, nie nur Farbe.
// Für Kategorie, Allergene und Steuersatz in den Blättern der Speisekarte.
export function ChoiceChips<T extends string>({
  title,
  options,
  isOn,
  onPick,
  hint,
}: {
  readonly title: string;
  readonly options: readonly { readonly id: T; readonly label: string }[];
  readonly isOn: (id: T) => boolean;
  readonly onPick: (id: T) => void;
  readonly hint?: ReactNode;
}) {
  const titleId = useId();
  return (
    <div className="sheet__group">
      <h3 id={titleId}>{title}</h3>
      <div className="chips" role="group" aria-labelledby={titleId}>
        {options.map((option) => {
          const on = isOn(option.id);
          return (
            <button
              key={option.id}
              type="button"
              className="btn"
              aria-pressed={on}
              onClick={() => onPick(option.id)}
            >
              {on ? <TickIcon /> : null}
              {option.label}
            </button>
          );
        })}
      </div>
      {hint}
    </div>
  );
}
