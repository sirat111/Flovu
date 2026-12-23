// Ein Feld der Preisliste und des Vertrags: Beschriftung, Eingabe, Fehler und Hinweise, für Vorleser verbunden. Die
// Fehlermeldung trägt keine Live-Rolle; vorgelesen wird sie mit dem Fokus und über die dauerhafte Region der App.
export function Field({
  id,
  label,
  hiddenPrefix,
  optional = false,
  type,
  value,
  error,
  hints = [],
  min,
  max,
  readOnly = false,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  // Nur für Vorleser vor der Beschriftung, etwa das Modul eines Preisfeldes.
  readonly hiddenPrefix?: string;
  readonly optional?: boolean;
  // `amount`: Zahl als Text mit deutschem Komma. `whole`: ganze Zahl.
  readonly type: 'date' | 'amount' | 'whole';
  readonly value: string;
  readonly error: string | null;
  readonly hints?: readonly string[];
  readonly min?: string;
  readonly max?: string;
  readonly readOnly?: boolean;
  readonly onChange: (value: string) => void;
}) {
  const errorId = `${id}-err`;
  const hintId = `${id}-hint`;
  const inputMode: 'numeric' | 'decimal' = type === 'whole' ? 'numeric' : 'decimal';
  const kind = type === 'date' ? { type: 'date', min, max } : { type: 'text', inputMode };
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {hiddenPrefix === undefined ? null : (
          <span className="visually-hidden">{`${hiddenPrefix}, `}</span>
        )}
        {label}
        {optional ? <span className="field__opt"> · freiwillig</span> : null}
      </label>
      <input
        className="field__input"
        id={id}
        {...kind}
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
