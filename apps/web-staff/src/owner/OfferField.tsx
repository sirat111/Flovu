import { useState, type ClipboardEvent } from 'react';
import { NAME_CUT } from './offer-sheet-text';

// Textfeld im Blatt „Angebot“ mit Hinweis und Fehler. Der Fehler hängt per `aria-describedby` am Feld und
// verschwindet, sobald getippt wird; angesagt wird er einmal mit der Zahl der fehlenden Angaben, nicht noch einmal hier.
// Solange für das Blatt gesendet wird, ist das Feld nur lesbar (weiter fokussierbar, der Grund hängt am Feld). Kürzt
// die Grenze eingefügten Text, sagt das Feld es — der Browser kürzt sonst still. `saved` nennt den Wert, der
// inzwischen anderswo gespeichert ist, wenn der Inhaber dasselbe Feld anders geändert hat.

function cutOnPaste(
  event: ClipboardEvent<HTMLInputElement>,
  maxLength: number | undefined,
): boolean {
  if (maxLength === undefined) return false;
  const field = event.currentTarget;
  const pasted = event.clipboardData.getData('text');
  const selected = (field.selectionEnd ?? 0) - (field.selectionStart ?? 0);
  return field.value.length - selected + pasted.length > maxLength;
}

export function OfferField({
  id,
  focusKey,
  label,
  value,
  error,
  hint,
  saved,
  inputMode,
  maxLength,
  lockedId,
  describedBy,
  say,
  onChange,
  onEnter,
}: {
  readonly id: string;
  readonly focusKey: string;
  readonly label: string;
  readonly value: string;
  readonly error: string | undefined;
  readonly hint: string;
  readonly saved?: string | undefined;
  readonly inputMode?: 'decimal';
  readonly maxLength?: number;
  // ID des Sperrgrunds, solange gesendet wird; `null`: frei.
  readonly lockedId: string | null;
  // Weiterer Text, der zum Feld gehört (ID), etwa ein Vergleichswert.
  readonly describedBy?: string;
  readonly say: (text: string) => void;
  readonly onChange: (value: string) => void;
  readonly onEnter: () => void;
}) {
  const [cut, setCut] = useState(false);
  const described = [
    `${id}-hint`,
    ...(describedBy === undefined ? [] : [describedBy]),
    ...(saved === undefined ? [] : [`${id}-saved`]),
    ...(cut ? [`${id}-cut`] : []),
    ...(error === undefined ? [] : [`${id}-err`]),
    ...(lockedId === null ? [] : [lockedId]),
  ].join(' ');
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <input
        className="field__input"
        id={id}
        data-focus-key={focusKey}
        type="text"
        autoComplete="off"
        enterKeyHint="done"
        inputMode={inputMode}
        maxLength={maxLength}
        readOnly={lockedId !== null}
        value={value}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={described}
        onPaste={(event) => {
          if (lockedId !== null || !cutOnPaste(event, maxLength)) return;
          setCut(true);
          say(NAME_CUT);
        }}
        onChange={(event) => {
          if (lockedId !== null) return;
          // Der gekürzte Text steht an der Grenze; erst wer darunter kürzt, braucht den Hinweis nicht mehr.
          const next = event.target.value;
          if (maxLength === undefined || next.length < maxLength) setCut(false);
          onChange(next);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          onEnter();
        }}
      />
      <p className="field__hint" id={`${id}-hint`}>
        {hint}
      </p>
      {saved === undefined ? null : (
        <p className="field__hint" id={`${id}-saved`}>
          {saved}
        </p>
      )}
      {cut ? (
        <p className="field__hint" id={`${id}-cut`}>
          {NAME_CUT}
        </p>
      ) : null}
      {error === undefined ? null : (
        <p className="field__error" id={`${id}-err`}>
          {error}
        </p>
      )}
    </div>
  );
}
