import { useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';

// Einfachwahl nach dem Muster der Pflicht-Auswahl in der Annahme (PositionSheet): `role="radio"` mit `aria-checked`,
// ein Tab-Halt je Gruppe (die gewählte, sonst die erste Option), Pfeiltasten, Pos1 und Ende wählen und setzen den
// Fokus. Enter wählt nicht (APG); die Leertaste löst den Klick aus.

export interface RadioOption {
  readonly id: string;
  readonly content: (checked: boolean) => ReactNode;
}

function nextIndex(key: string, index: number, last: number): number | null {
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return index === last ? 0 : index + 1;
    case 'ArrowLeft':
    case 'ArrowUp':
      return index === 0 ? last : index - 1;
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return null;
  }
}

export function RadioChips({
  labelledBy,
  className = 'chips',
  optionClass = 'btn',
  options,
  checked,
  focusKeyOf,
  counts,
  onChoose,
}: {
  // IDs der Überschrift und, wenn es einen gibt, des Fehlers: Der Fehler gehört in den Namen der Gruppe.
  readonly labelledBy: string;
  readonly className?: string;
  readonly optionClass?: string;
  readonly options: readonly RadioOption[];
  readonly checked: string | null;
  readonly focusKeyOf: (id: string) => string;
  readonly counts: (event: MouseEvent) => boolean;
  readonly onChoose: (id: string) => void;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const checkedIndex = options.findIndex((option) => option.id === checked);
  const stop = checkedIndex < 0 ? 0 : checkedIndex;
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      return;
    }
    const next = nextIndex(event.key, index, options.length - 1);
    const option = next === null ? undefined : options[next];
    if (next === null || option === undefined) return;
    event.preventDefault();
    refs.current[next]?.focus();
    if (option.id !== checked) onChoose(option.id);
  };
  return (
    <div className={className} role="radiogroup" aria-labelledby={labelledBy}>
      {options.map((option, index) => {
        const on = index === checkedIndex;
        return (
          <button
            key={option.id}
            ref={(element) => {
              refs.current[index] = element;
            }}
            type="button"
            className={optionClass}
            role="radio"
            aria-checked={on}
            tabIndex={index === stop ? 0 : -1}
            data-focus-key={focusKeyOf(option.id)}
            onKeyDown={(event) => onKeyDown(event, index)}
            onClick={(event) => {
              if (!counts(event) || on) return;
              onChoose(option.id);
            }}
          >
            {option.content(on)}
          </button>
        );
      })}
    </div>
  );
}
