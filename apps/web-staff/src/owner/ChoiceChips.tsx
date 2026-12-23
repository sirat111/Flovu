import { useId, type ReactNode } from 'react';
import type { OperatorPermission } from '@fluvo/schemas';
import { TickIcon } from '../icons';
import { useWriteLock, useWriteLockReasonId } from '../operator/write-lock';

// Auswahl als Chips mit Überschrift (Baustein `.chips`): gewählt heißt `aria-pressed` und Häkchen, nie nur Farbe.
// Für Kategorie, Allergene und Steuersatz in den Blättern der Speisekarte. Im Betreiber-Zugriff (ADR 0075) ohne die
// Befugnis zeigen sie nur, was gespeichert ist: jeder Chip gesperrt, die Gruppe verweist einmal auf den Grund im Kopf
// des Blatts.
export function ChoiceChips<T extends string>({
  title,
  permission,
  options,
  isOn,
  onPick,
  hint,
  idOf,
  lockedWhy: ownWhy = null,
  onBlocked,
}: {
  readonly title: string;
  // Mit welcher Befugnis im Betreiber-Zugriff gewählt werden kann.
  readonly permission: OperatorPermission;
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
  const lockedWhy = useWriteLock(permission) ?? ownWhy;
  const lockId = useWriteLockReasonId(lockedWhy);
  return (
    <div className="sheet__group">
      <h3 id={titleId}>{title}</h3>
      <div className="chips" role="group" aria-labelledby={titleId} aria-describedby={lockId}>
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
              {lockedWhy === null || lockId !== undefined ? null : (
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
