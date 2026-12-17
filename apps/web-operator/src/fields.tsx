import { useEffect, useRef } from 'react';

// Eingabefelder der Betreiber-App: Beschriftung, Hinweis und Fehlertext hängen am Feld. Das Code-Feld ist bei der
// Anmeldung und bei der erneuten Abfrage vor einem Zugriff dasselbe.

const CODE_LENGTH = 6;
const CODE_PATTERN = new RegExp(`^\\d{${CODE_LENGTH}}$`);

// Authenticator-Apps zeigen den Code mit Leerzeichen.
export function codeFrom(value: string): string {
  return value.replace(/\s/g, '');
}

export function codeProblem(code: string): string | null {
  if (code === '') return 'Code fehlt.';
  return CODE_PATTERN.test(code) ? null : `Der Code hat ${CODE_LENGTH} Ziffern.`;
}

interface FieldProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly busy: boolean;
  readonly error: string | null;
  // Das Feld ist falsch, aber der Grund steht in der Meldung über dem Formular.
  readonly invalid?: boolean;
  // Kennung der Meldung über dem Formular, solange sie dasteht.
  readonly failureId: string | null;
  readonly focusRequest: number;
  readonly onChange: (value: string) => void;
  readonly type: 'text' | 'password';
  readonly autoComplete: string;
  readonly hint?: string;
  readonly inputMode?: 'numeric';
  readonly noAutoCapitalize?: boolean;
}

export function Field({
  id,
  label,
  value,
  busy,
  error,
  invalid = false,
  failureId,
  focusRequest,
  onChange,
  type,
  autoComplete,
  hint,
  inputMode,
  noAutoCapitalize = false,
}: FieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusRequest > 0) inputRef.current?.focus();
  }, [focusRequest]);

  const describedBy = [`${id}-err`, hint ? `${id}-hint` : '', failureId ?? '']
    .filter(Boolean)
    .join(' ');
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <input
        ref={inputRef}
        className="field__input"
        id={id}
        name={id}
        type={type}
        autoComplete={autoComplete}
        {...(inputMode ? { inputMode } : {})}
        {...(noAutoCapitalize ? { autoCapitalize: 'none' } : {})}
        spellCheck={type === 'password' ? undefined : false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby={describedBy}
        aria-invalid={error !== null || invalid ? true : undefined}
        aria-required="true"
        readOnly={busy}
      />
      <p className="field__error" id={`${id}-err`}>
        {error ?? ''}
      </p>
      {hint ? (
        <p className="field__hint" id={`${id}-hint`}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

// Kein maxlength: Ein eingefügter Code mit Leerzeichen würde sonst abgeschnitten.
export function CodeField(
  props: Omit<FieldProps, 'label' | 'type' | 'autoComplete' | 'inputMode' | 'hint'>,
) {
  return (
    <Field
      {...props}
      label="Code"
      type="text"
      autoComplete="one-time-code"
      inputMode="numeric"
      hint={`${CODE_LENGTH} Ziffern aus der Authenticator-App`}
    />
  );
}
