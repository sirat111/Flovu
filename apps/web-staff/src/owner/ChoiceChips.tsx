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
  idOf,
  lockedWhy = null,
  onBlocked,
}: {
  readonly title: string;
  readonly options: readonly { readonly id: T; readonly label: string }[];
  readonly isOn: (id: T) => boolean;
  readonly onPick: (id: T) => void;
  readonly hint?: ReactNode;
  // Gesetzt: Jeder Chip hat diese ID, etwa damit der Fokus nach einer Rückfrage dorthin zurückfindet.
  readonly idOf?: (id: T) => string;
  // Gesetzt: Gerade lässt sich nichts wählen; ein Tipp nennt den Grund (nie stumm gesperrt).
  readonly lockedWhy?: string | null;
  readonly onBlocked?: (why: string) => void;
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
              id={idOf?.(option.id)}
              type="button"
              className="btn"
              aria-pressed={on}
              aria-disabled={lockedWhy === null ? undefined : true}
              onClick={() => {
                if (lockedWhy === null) onPick(option.id);
                else onBlocked?.(lockedWhy);
              }}
            >
              {on ? <TickIcon /> : null}
              {option.label}
              {lockedWhy === null ? null : (
                <span className="visually-hidden">. Gesperrt. {lockedWhy}</span>
              )}
            </button>
          );
        })}
      </div>
      {hint}
    </div>
  );
}
