// Ein Feld der Preisliste: Beschriftung, Eingabe, Fehler und Hinweise, für Vorleser verbunden. Die Fehlermeldung trägt
// keine Live-Rolle; vorgelesen wird sie mit dem Fokus und über die dauerhafte Region der App.
export function Field({
  id,
  label,
  type,
  value,
  error,
  hints = [],
  min,
  readOnly = false,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  // `amount`: Zahl als Text mit deutschem Komma.
  readonly type: 'date' | 'amount';
  readonly value: string;
  readonly error: string | null;
  readonly hints?: readonly string[];
  readonly min?: string;
  readonly readOnly?: boolean;
  readonly onChange: (value: string) => void;
}) {
  const errorId = `${id}-err`;
  const hintId = `${id}-hint`;
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <input
        className="field__input"
        id={id}
        {...(type === 'date' ? { type: 'date', min } : { type: 'text', inputMode: 'decimal' })}
        autoComplete="off"
        value={value}
        readOnly={readOnly}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error === null ? undefined : true}
        aria-describedby={hints.length > 0 ? `${errorId} ${hintId}` : errorId}
      />
      <p className="field__error" id={errorId}>
        {error ?? ''}
      </p>
      {hints.length > 0 ? (
        <div id={hintId}>
          {hints.map((hint) => (
            <p key={hint} className="field__hint">
              {hint}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}
